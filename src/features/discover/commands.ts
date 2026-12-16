import { createServerFn } from "@tanstack/react-start";
import { interval, researchGap } from "../research/store.server";
import type { DiscoverData } from "./types";
import { aniListEnabled } from "../../integrations/anilist/client";
import { tmdbConfigured } from "../../integrations/tmdb/client";
import { getDatabase } from "../../db/client";
import { registerIssue, recordView, viewInput } from "./measurement/exposure";
import { z } from "zod";
import { getArchive } from "./archive-server";
import { getDiscover, dismissPick, addDiscoverPick } from "./server";
import { nextAiring } from "./spotlight";
import { editionSnapshot } from "./revision";
import { getTrackedAirtimes } from "./airtimes";
export const loadEditionRevision = createServerFn({ method: "GET" }).handler(() => {
  if (!aniListEnabled()) return null;
  return {
    ...editionSnapshot(),
    spotlight: nextAiring(new Date().toISOString().slice(0, 10)),
  };
});
export const discover = createServerFn({ method: "GET" }).handler(async () => {
  const expected = interval("seasonal");
  const { researchPublication, ...data }: DiscoverData = await getDiscover();
  let issue: string | null = null;
  if (expected && researchPublication) {
    try {
      issue = registerIssue(getDatabase(), data.picks, data.ranking ?? "local", Date.now(), {
        expected,
        publication: researchPublication,
        sequels: data.sequels,
        upcoming: data.upcoming,
      });
    } catch {
      if (interval("seasonal") === expected) researchGap();
      console.warn("Discover measurement unavailable for this issue");
    }
  }
  return {
    ...data,
    issue,
    researchInteractions: !!issue && interval("interactions") === expected,
    catalogConfigured: tmdbConfigured(),
  };
});
export const archive = createServerFn({ method: "GET" }).handler(async () => {
  const expected = interval("archive");
  const cards = await getArchive();
  if (expected) {
    try {
      const archiveIssue = registerIssue(getDatabase(), cards, "archive", Date.now(), { expected });
      if (archiveIssue) {
        const archiveInteractions = interval("interactions") === expected;
        return cards.map((card) => ({ ...card, archiveIssue, archiveInteractions }));
      }
    } catch {
      if (interval("archive") === expected) researchGap();
      console.warn("Discover measurement unavailable for this archive");
    }
  }
  return cards;
});
export const reportView = createServerFn({ method: "POST" })
  .validator(viewInput)
  .handler(({ data }) => {
    recordView(getDatabase(), data);
  });
export const airtimes = createServerFn({ method: "GET" }).handler(() => getTrackedAirtimes());
const pickIdentity = z.strictObject({ tmdbId: z.int().positive(), animeId: z.int().positive() });
export const dismiss = createServerFn({ method: "POST" })
  .validator(pickIdentity)
  .handler(({ data }) => dismissPick(data.animeId, data.tmdbId));
export const addPick = createServerFn({ method: "POST" })
  .validator(pickIdentity)
  .handler(({ data }) => addDiscoverPick(data.tmdbId, data.animeId));
