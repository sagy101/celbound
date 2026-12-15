import { dateLabel } from "../calendar/dates";
import { episodeCode } from "../show/components/show-print";
import type { nextAiring } from "./spotlight";
import "./discover-opening.css";

// The schedule comes from Library. Only the rotating cover art is decorative.
export function DiscoverOpening({ spotlight }: { spotlight?: ReturnType<typeof nextAiring> }) {
  const date = spotlight
    ? dateLabel(spotlight.date, { day: "numeric", month: "short", year: "numeric" })
    : "";
  return (
    <section className="discover-opening" role="status">
      <div className="opening-cover" aria-hidden="true">
        <span />
        <span />
      </div>
      <div className="opening-copy">
        <h2>
          Opening <em>this issue…</em>
        </h2>
        {spotlight ? (
          <p className="opening-airing">
            <span>
              Library ·{" "}
              <time dateTime={spotlight.date} aria-label={"Airs " + date}>
                {date}
              </time>
              {" · "}
              {episodeCode(spotlight.season, spotlight.episode)}
            </span>
            <strong>{spotlight.title}</strong>
          </p>
        ) : (
          <p>Checking seasonal anime and upcoming releases.</p>
        )}
      </div>
    </section>
  );
}
