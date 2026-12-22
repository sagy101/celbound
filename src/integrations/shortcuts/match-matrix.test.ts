import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { shortcutSchema } from "../../lib/shortcut";
import { searchLink } from "../../lib/shortcut-url";
import { readPublic } from "./http";
import { matchEpisode } from "./match";
import fixtures from "./match-matrix.fixtures.json";

vi.mock("./http", () => ({ readPublic: vi.fn() }));

const target = z.strictObject({
  title: z.string(),
  aliases: z.array(z.string()).optional(),
  season: z.int().positive(),
  episode: z.int().positive(),
  name: z.string().optional(),
  repeatedName: z.boolean().optional(),
});
const path = z.string().regex(/^\/(?!\/)/);
const scenario = z.strictObject({
  id: z.string(),
  description: z.string(),
  target: target.partial().optional(),
  mode: z.enum(["title", "episode"]).default("title"),
  overrides: z.record(path, z.string().nullable()).optional(),
  mustRead: z.array(path).default([]),
  forbid: z.array(path).default([]),
  expect: z.enum(["episode", "series", "choices", "search"]),
  href: path.optional(),
  options: z.array(path).min(1).max(3).optional(),
});
const profiles = z
  .array(
    z.strictObject({
      id: z.string(),
      description: z.string(),
      origin: z.string().regex(/^https:\/\/[a-z0-9-]+\.example$/),
      search: z.string(),
      target,
      pages: z.record(path, z.string()),
      cases: z.array(scenario),
    }),
  )
  .parse(fixtures);

function simulateSite(origin: string, pages: Record<string, string | null>) {
  const trace: string[] = [];
  vi.mocked(readPublic)
    .mockReset()
    .mockImplementation((url, signal, kind) => {
      expect(kind).toBe("html");
      expect(new URL(url).origin).toBe(origin);
      const key = url.slice(origin.length);
      trace.push(key);
      const html = pages[key];
      return Promise.resolve(
        !html || signal.aborted
          ? null
          : { url, type: "text/html", bytes: new TextEncoder().encode(html) },
      );
    });
  return trace;
}

// A layout must work under another origin without a domain-specific rule.
for (const [index, profile] of profiles.entries()) {
  const rotated = profiles[(index + 3) % profiles.length];
  if (!rotated) throw new Error("Missing alternate origin");
  describe.each([profile.origin, rotated.origin])(`${profile.description} %s`, (origin) => {
    it.each(profile.cases)("$id · $description", async (row) => {
      const service = shortcutSchema.parse({
        id: "26a36679-dc80-496e-8055-3cf932c86ae0",
        name: "Paper",
        origin,
        mode: row.mode,
        search: profile.search.replace(profile.origin, origin),
      });
      const pages = { ...profile.pages, ...row.overrides };
      const trace = simulateSite(origin, pages);
      const request = target.parse({ ...profile.target, ...row.target });
      const result = await matchEpisode(service, request, new AbortController().signal);

      const start = searchLink(service, request).slice(origin.length);
      expect(Object.hasOwn(pages, start)).toBe(true);
      expect(trace[0]).toBe(start);
      expect(trace.length).toBeLessThanOrEqual(6);
      for (const forbidden of row.forbid) expect(trace).not.toContain(forbidden);
      expect(result?.kind ?? "search").toBe(row.expect);
      const destinations = row.options ?? (row.href ? [row.href] : []);
      expect(result?.links.map((link) => link.href) ?? []).toEqual(
        destinations.map((href) => origin + href),
      );
      // A fallback without reading the conflicting page does not exercise its evidence.
      for (const required of [...destinations, ...row.mustRead]) expect(trace).toContain(required);
    });
  });
}
