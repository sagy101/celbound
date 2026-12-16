import { tmdbImageUrl } from "../../../integrations/tmdb/image";
import type { ReactNode } from "react";
import { CatalogImage } from "../../../ui/catalog-image";
import type { LibraryShow } from "../types";
import "./show-print.css";

export const statusLabels = {
  watching: "Watching",
  "caught-up": "Caught up",
  plan: "Plan to watch",
  completed: "Completed",
  paused: "Paused",
  dropped: "Dropped",
} satisfies Record<LibraryShow["status"], string>;
const stocks = ["pulp", "pink", "canary", "cyan"];
export function stockFor(id: number) {
  return stocks[id % stocks.length];
}
export function episodeCode(season: number, episode: number) {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}
export function showFacts(show: LibraryShow, today: string) {
  let total = 0,
    watched = 0;
  let nextAir: string | null = null;
  for (const e of show.episodes) {
    if (e.seasonNumber === 0 || e.airDate === null) continue;
    if (e.airDate <= today) {
      total++;
      if (e.watched) watched++;
    } else if (nextAir === null || e.airDate < nextAir) nextAir = e.airDate;
  }
  return { total, watched, nextAir, progress: total === 0 ? 0 : watched / total };
}
export function Poster({
  show,
  children,
}: {
  show: Pick<LibraryShow, "name" | "posterPath">;
  children?: ReactNode;
}) {
  const initials = show.name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("");
  const print = (
    <span className="show-print-type" aria-hidden="true">
      <b>{initials}</b>
    </span>
  );
  return (
    <div className="show-print-poster">
      {show.posterPath ? (
        <CatalogImage src={tmdbImageUrl("w342", show.posterPath)}>{print}</CatalogImage>
      ) : (
        print
      )}
      {children}
    </div>
  );
}
