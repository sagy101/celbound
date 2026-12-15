import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import type { LibraryEpisode, LibraryShow } from "../types";

export function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => {
    root.render(node);
  });
  return () => {
    root.unmount();
    host.remove();
  };
}
export function episode(n: number, extra: Partial<LibraryEpisode> = {}): LibraryEpisode {
  return {
    tmdbId: n,
    showId: 7,
    seasonNumber: 1,
    episodeNumber: n,
    name: `Chapter ${String(n)}`,
    airDate: "2020-01-01",
    runtime: 25,
    stillPath: null,
    watched: false,
    source: null,
    changedAt: null,
    ...extra,
  };
}
export function series(name: string, extra: Partial<LibraryShow> = {}): LibraryShow {
  return {
    name,
    tmdbId: 7,
    originalName: name,
    overview: "A young apprentice leaves home to find the last summer train.",
    posterPath: null,
    backdropPath: null,
    tmdbStatus: "Returning Series",
    firstAirDate: "2020-01-01",
    genres: ["Adventure"],
    networks: ["NHK"],
    manualStatus: null,
    addedAt: "2020-01-01",
    lastActivityAt: "2020-01-01",
    refreshedAt: "2020-01-01",
    status: "watching",
    episodes: [
      episode(1, { watched: true, source: "import" }),
      episode(2),
      episode(3, { airDate: "2099-01-01" }),
      episode(4, { seasonNumber: 0, source: "crunchyroll", watched: true }),
    ],
    ...extra,
  };
}
