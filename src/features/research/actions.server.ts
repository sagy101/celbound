import { record } from "./store.server";

export function recordDismissal(animeId: number, tmdbId: number, expected: string | null) {
  record("library", () => ({ kind: "actions", action: "dismiss", tmdbId, animeId }), expected);
}
