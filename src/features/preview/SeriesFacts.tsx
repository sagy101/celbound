import { ReadingInsert } from "../../ui/primitives/reading-insert";
import type { Details } from "./details";

function episodeCount(count: number) {
  return count ? String(count) + (count === 1 ? " episode" : " episodes") : "Count unknown";
}

function totals({ seasons, episodes, seasonCounts }: Details) {
  if (!seasons) return "Season and episode counts unknown";
  const count = String(seasons) + (seasons === 1 ? " season" : " seasons");
  if (!episodes) return count + " · Episode count unknown";
  if (seasonCounts?.some((s) => !s.episodes)) return count + " · Episode counts incomplete";
  return count + " · " + episodeCount(episodes);
}

export function SeriesFacts({
  info,
  heading,
  showYear,
}: {
  info: Details;
  heading: string;
  showYear: boolean;
}) {
  return (
    <>
      <h3>{info.title === heading ? "Series guide" : "Full series · " + info.title}</h3>
      {info.original && info.original !== info.title && info.original !== heading && (
        <p>{info.original}</p>
      )}
      <p className="story-line">
        {["TMDB", showYear && info.year, info.status].filter(Boolean).join(" · ")}
      </p>
      <p>{totals(info)}</p>
      {info.genres.length > 0 && <p>{info.genres.join(" · ")}</p>}
      {info.seasonCounts && info.seasonCounts.length > 1 && (
        <ReadingInsert className="story-seasons" icon="film" label="Episodes by season">
          <dl>
            {info.seasonCounts.map(({ season, episodes }) => (
              <div key={season}>
                <dt>Season {season}</dt>
                <dd>{episodeCount(episodes)}</dd>
              </div>
            ))}
          </dl>
          <small>TMDB seasons can span multiple parts. Specials excluded.</small>
        </ReadingInsert>
      )}
      <p className="story-copy">{info.overview || "No series synopsis available yet."}</p>
    </>
  );
}
