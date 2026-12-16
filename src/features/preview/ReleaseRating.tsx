import { restoreStoryFocus } from "../screening/restore-story-focus";
import { useEffect, useState } from "react";
import type { Rating } from "../../integrations/mal/client";
export type ReadRating = (
  animeId: number,
  tmdbId: number,
  ratingKey: string,
) => Promise<Rating | null>;

interface Props {
  animeId: number;
  tmdbId: number;
  ratingKey: string | undefined;
  read: ReadRating | undefined;
  score: number | null;
}

// A refreshed edition can correct a mapping or revoke eligibility in an open story.
export function ReleaseRating(props: Props) {
  // The spread resets on a story change. Keep its space, never its withdrawn score.
  const lookup = Boolean(props.read && props.ratingKey);
  const [reserved, setReserved] = useState(lookup);
  if (lookup && !reserved) setReserved(true);
  const identity = [props.animeId, props.tmdbId, props.ratingKey, Boolean(props.read)].join("/");
  return <RatingLine key={identity} {...props} reserved={reserved} />;
}

// Keep the original catalog score available while the optional edition check runs.
function RatingLine({
  animeId,
  tmdbId,
  read,
  score,
  ratingKey,
  reserved,
}: Props & { reserved: boolean }) {
  const [result, setResult] = useState<Rating | null | undefined>(undefined);
  useEffect(() => {
    if (!read || !ratingKey) return;
    let live = true;
    void read(animeId, tmdbId, ratingKey).then(
      (value) => {
        if (live) setResult(value);
      },
      () => {
        if (live) setResult(null);
      },
    );
    return () => {
      live = false;
    };
  }, [animeId, tmdbId, read, ratingKey]);
  const lookup = Boolean(read && ratingKey);
  const pending = lookup && result === undefined;
  if (!lookup && !score)
    return reserved ? <div className="release-rating" data-lookup="true" /> : null;
  return (
    <div className="release-rating" data-lookup={reserved} role="status">
      {result ? (
        <>
          <a
            ref={restoreStoryFocus}
            href={"https://myanimelist.net/anime/" + String(result.id)}
            target="_blank"
            rel="noreferrer"
          >
            {result.mean.toFixed(2)}/10 on MyAnimeList
          </a>
          <span>
            {result.votes.toLocaleString("en-US")} {result.votes === 1 ? "vote" : "votes"}
          </span>
        </>
      ) : (
        <>
          {score ? <span>{score}% on AniList</span> : null}
          {pending && <span>Checking edition…</span>}
          {!pending && !score && <span>Rating unavailable</span>}
        </>
      )}
    </div>
  );
}
