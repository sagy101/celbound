import { hashPassphrase } from "../lib/passphrase";
import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveComparison } from "../features/discover/evaluation/archive-comparison";
import { digest } from "../features/discover/evaluation/snapshot";
import { publicCatalog } from "../features/discover/catalog";
import { archiveIds } from "../features/discover/archive-pool";
import { animeByIds, calendarSeasons } from "../integrations/anilist/client";
import { getArchive } from "../features/discover/archive-server";
import { getDiscover } from "../features/discover/server";
import { getDatabase } from "../db/client";

it.skipIf(process.env.LIVE_DISCOVER !== "1")(
  "reads the live anonymous seasonal and archive catalogs and TV map",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "discover-live-"));
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("Claude_API_KEY", "");
    vi.stubEnv("DISCOVER_MEASUREMENT", "0");
    vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(16).toString("hex")));
    try {
      const data = await getDiscover();
      expect(data.picks.length).toBeGreaterThan(0);
      expect(data.upcoming.length).toBeGreaterThan(0);
      const now = new Date();
      const archive = await getArchive();
      const reserved = new Set(
        [...data.picks, ...data.sequels, ...data.upcoming].map((c) => c.tmdbId),
      );
      expect(archive.length).toBeGreaterThan(0);
      expect(archive.some((card) => reserved.has(card.tmdbId))).toBe(false);
      expect(new Set(archive.map((card) => card.tmdbId)).size).toBe(archive.length);
      // Replay the same anonymous catalog pages from the shared cache. Compare the
      // resulting order to the actual server output before drawing conclusions.
      const [mapping, current, next] = await publicCatalog(calendarSeasons(now));
      const excluded = new Set<number>();
      for (const a of [...current, ...next]) {
        const tv = mapping.get(a.id);
        if (tv) excluded.add(tv.tmdbId);
      }
      const connections = new Map<number, number>();
      const rows = await animeByIds(archiveIds(mapping, connections, excluded, now));
      const draw = {
        now,
        mapping,
        connections,
        rows,
        excluded,
        withdrawn: new Set<number>(),
        sources: new Map<number, { tmdbId: number; title: string }>(),
      };
      const anonymous = archiveComparison({ ...draw, weights: {} });
      expect(anonymous.personalized.orderHash).toBe(digest(archive.slice(0, 6).map((a) => a.id)));
      expect(anonymous.reachable).toBe(archive.length);
      const example = archiveComparison({
        ...draw,
        weights: { "Genre: Adventure": 8, "Genre: Romance": -8 },
      });
      expect(example.poolHash).toBe(anonymous.poolHash);
      expect(example.popularity.orderHash).toBe(anonymous.popularity.orderHash);
      console.log("Anonymous archive overlap", anonymous.overlap);
      console.log("Public draw with fictional preferences", JSON.stringify(example));
      const years = archive.map((card) => Number(card.premiere?.slice(-4)));
      console.log(
        "Archive picks, earliest and latest year",
        archive.length,
        Math.min(...years),
        Math.max(...years),
      );
      console.log(
        "Live Discover",
        data.season,
        data.picks.length,
        data.nextSeason,
        data.upcoming.length,
      );
    } finally {
      getDatabase().$client.close();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);
