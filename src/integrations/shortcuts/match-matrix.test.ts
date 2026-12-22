import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { shortcutObservation, type ShortcutObservation } from "../../lib/shortcut-observation";
import { shortcutSchema, type Shortcut, type ShortcutTarget } from "../../lib/shortcut";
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

async function observeLookup(
  service: Shortcut,
  request: ShortcutTarget,
  pages: Record<string, string | null>,
) {
  const trace = simulateSite(service.origin, pages);
  const observations: ShortcutObservation[] = [];
  const result = await matchEpisode(service, request, new AbortController().signal, (item) =>
    observations.push(item),
  );
  expect(observations).toHaveLength(1);
  const summary = shortcutObservation.parse(observations[0]);
  expect(summary.reads).toBe(trace.length);
  return { result, summary, trace };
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
      const request = target.parse({ ...profile.target, ...row.target });
      const { result, summary: evidence, trace } = await observeLookup(service, request, pages);
      expect(evidence.episodeConfirmed).toBe(row.expect === "episode");
      expect(evidence.reason === "episode").toBe(row.expect === "episode");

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

describe("private match evidence", () => {
  const origin = "https://letterpress.example";
  const service = shortcutSchema.parse({
    id: "8dd56aef-dd3e-45f9-b757-f374106b30f7",
    name: "Letterpress",
    origin,
    mode: "title",
    search: origin + "/find?q={query}",
  });
  const signal = new AbortController().signal;
  const goal = { title: "Cloud & Tides", season: 2, episode: 3, name: "Third Light" };
  const search = searchLink(service, goal).slice(origin.length);
  const title = "<h1>Cloud &amp; Tides</h1>";
  const episode = "<h1>Cloud &amp; Tides S02E03</h1>";
  const series = link("/show", "Cloud &amp; Tides");
  const detail = link("/episode", "S2 E3");
  const pages = new Map<string, string>();
  beforeEach(() => {
    pages.clear();
  });
  function link(href: string, name: string) {
    return '<a href="' + href + '">' + name + "</a>";
  }
  function record(request: ShortcutTarget = goal) {
    return observeLookup(service, request, Object.fromEntries(pages));
  }

  it("checks an exact episode under a trusted alias after a series-only hit", async () => {
    pages.set(search, series);
    pages.set("/show", title);
    pages.set("/find?q=Hoshi", link("/show", "Hoshi") + link("/episode", "Hoshi S2E3"));
    pages.set("/episode", episode);
    const { result, summary } = await record({ ...goal, aliases: ["Hoshi"] });
    expect(result?.kind).toBe("episode");
    expect(summary).toEqual({
      method: "title",
      reads: 4,
      aliasTried: true,
      episodeLink: true,
      selectorTried: false,
      seriesConfirmed: true,
      episodeConfirmed: true,
      reason: "episode",
    });
    expect(shortcutObservation.safeParse({ ...summary, href: origin }).success).toBe(false);
    expect(shortcutObservation.safeParse({ ...summary, reads: 7 }).success).toBe(false);
  });

  it("does not swap a verified series for an alias that lists another edition", async () => {
    pages.set(search, series);
    pages.set("/show", title);
    pages.set("/find?q=Hoshi", link("/remake", "Hoshi") + link("/episode", "Hoshi S2E3"));
    pages.set("/episode", episode);
    const { result, summary } = await record({ ...goal, aliases: ["Hoshi"] });
    expect(result).toMatchObject({ kind: "series", links: [{ href: origin + "/show" }] });
    expect(summary).toMatchObject({ reads: 3, aliasTried: true, episodeConfirmed: false });
  });

  it.each([
    ["/episode", "<h1>Other Story</h1>", "unverified-episode"],
    ["/episode?ep=2", episode, "selector-conflict"],
  ])("keeps a verified series and records why %s was rejected", async (href, html, reason) => {
    pages.set(search, series);
    pages.set("/show", title + link(href, "S2 E3"));
    pages.set(href, html);
    const { result, summary } = await record();
    expect(result?.kind).toBe("series");
    expect(summary).toMatchObject({
      reason,
      episodeLink: true,
      seriesConfirmed: true,
      episodeConfirmed: false,
    });
  });

  it("separates an unreadable search from an empty result", async () => {
    expect((await record()).summary.reason).toBe("no-response");
    pages.set(search, "<main>No results</main>");
    expect((await record()).summary.reason).toBe("unverified-series");
  });

  it("reports competing links even when one episode verifies", async () => {
    pages.set(
      search,
      link("/episode", goal.title + " S2E3") + link("/other", goal.title + " S2E3"),
    );
    pages.set("/episode", episode);
    const { result, summary } = await record();
    expect(result).toBeNull();
    expect(summary).toMatchObject({ reason: "competing-episodes", episodeConfirmed: false });
  });

  it("records a selected number separately from a published episode link", async () => {
    pages.set(
      search,
      series +
        '<article><img alt="Cloud &amp; Tides">' +
        link("/play?ep=2", "Play episode 2") +
        "</article>",
    );
    pages.set("/show", title + "<p>Season 2</p>" + link("/play", "Play"));
    pages.set("/play?ep=3", title + "<main><span>Episode 3</span></main>" + series);
    const { result, summary } = await record();
    expect(result?.kind).toBe("episode");
    expect(summary).toMatchObject({ selectorTried: true, episodeLink: false, reads: 3 });
  });

  it("keeps series-only searches separate and does not send more queries after success", async () => {
    pages.set(search, series);
    pages.set("/show", title + detail);
    const { result, summary } = await record({ title: goal.title, aliases: ["Hoshi"] });
    expect(result?.kind).toBe("series");
    expect(summary).toMatchObject({ reason: "series", aliasTried: false, reads: 2 });
  });

  it("reports exhausted search budgets without exposing addresses", async () => {
    simulateSite(origin, {});
    const observe = vi.fn();
    await matchEpisode(
      { ...service, mode: "episode" },
      { ...goal, aliases: ["Hoshi", "Kumo", "Cloud"] },
      signal,
      observe,
    );
    expect(readPublic).toHaveBeenCalledTimes(6);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "episode",
        reads: 6,
        reason: "request-limit",
        aliasTried: true,
      }),
    );
  });

  it("skips cancelled observations", async () => {
    const observe = vi.fn();
    await matchEpisode(service, goal, AbortSignal.abort(), observe);
    expect(observe).not.toHaveBeenCalled();
  });
});
