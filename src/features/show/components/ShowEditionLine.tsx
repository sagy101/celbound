import { useEffect, useState } from "react";
import { EditionStamp } from "../../preview/ReleaseRating";
import { NudityNotice } from "../../preview/NudityNotice";
import type { ShowEdition } from "../show-edition-command";
import "./show-edition.css";

export type ReadEdition = (id: number, season: number) => Promise<ShowEdition | null>;

interface Props {
  id: number;
  season: number | undefined;
  read: ReadEdition;
  firstRelease?: boolean;
}

export function ShowEditionLine({ id, season, read, firstRelease }: Props) {
  const [edition, setEdition] = useState<ShowEdition | null>();
  useEffect(() => {
    if (!season) return;
    let current = true;
    void read(id, season).then(
      (value) => {
        if (current) setEdition(value);
      },
      () => {
        if (current) setEdition(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id, season, read]);
  const scope = firstRelease
    ? "First release"
    : season === 0
      ? "Specials"
      : "Season " + String(season);
  const pending = !!season && edition === undefined;
  return (
    <div className="show-edition" role="status">
      <div className="show-edition-scope">
        {season !== undefined && <b>{scope}</b>}
        {edition?.nudity && <NudityNotice />}
      </div>
      <div className="release-rating" data-lookup="true">
        {edition?.rating ? (
          <EditionStamp rating={edition.rating} />
        ) : (
          <span
            key={pending ? "waiting" : "printed"}
            className={pending ? "rating-check" : "show-edition-note"}
          >
            {pending
              ? "Checking edition…"
              : edition?.score
                ? String(edition.score) + "% on AniList"
                : "Rating unavailable"}
          </span>
        )}
      </div>
    </div>
  );
}
