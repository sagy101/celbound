import { restoreStoryFocus } from "../screening/restore-story-focus";
import { useEffect, useRef, useState } from "react";
import type { Rating } from "../../integrations/mal/client";
import "./release-rating.css";

export type ReadRating = (
  animeId: number,
  tmdbId: number,
  ratingKey: string,
  signal?: AbortSignal,
) => Promise<Rating | null>;

export type SubscribeRating = (
  animeId: number,
  tmdbId: number,
  key: string,
  notify: (rating: Rating) => void,
) => () => void;

interface Props {
  subscribe?: SubscribeRating | undefined;
  card?: boolean;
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

// A card outside the viewport should not occupy a place in the request queue.
// Opening a story always asks immediately, even when its card is offscreen.
function watchCard(element: Element, load: (signal: AbortSignal) => void) {
  let current: AbortController | undefined;
  let visible = false;
  function update() {
    if (!visible || document.hidden) {
      current?.abort();
      current = undefined;
    } else if (!current) {
      current = new AbortController();
      load(current.signal);
    }
  }
  const observer = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? false;
    update();
  });
  observer.observe(element);
  document.addEventListener("visibilitychange", update);
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", update);
    current?.abort();
  };
}

function RatingLine({
  animeId,
  tmdbId,
  read,
  score,
  ratingKey,
  reserved,
  subscribe,
  card,
}: Props & { reserved: boolean }) {
  const [result, setResult] = useState<Rating | null | undefined>(undefined);
  const line = useRef<HTMLDivElement>(null);
  // Opening the story can retry a failed card lookup. Adopt its verified score.
  useEffect(() => {
    if (result === null && ratingKey) return subscribe?.(animeId, tmdbId, ratingKey, setResult);
  }, [result, animeId, tmdbId, ratingKey, subscribe]);
  useEffect(() => {
    if (!read || !ratingKey || result !== undefined) return;
    function settle(request: Promise<Rating | null>, signal: AbortSignal) {
      void request.then(
        (value) => {
          if (!signal.aborted) setResult(value);
        },
        () => {
          if (!signal.aborted) setResult(null);
        },
      );
    }
    const article = line.current?.closest("article");
    if (card && article) {
      return watchCard(article, (signal) => {
        settle(read(animeId, tmdbId, ratingKey, signal), signal);
      });
    }
    const request = new AbortController();
    settle(read(animeId, tmdbId, ratingKey), request.signal);
    return () => {
      request.abort();
    };
  }, [animeId, tmdbId, read, ratingKey, card, result]);
  const pending = Boolean(read && ratingKey) && result === undefined;
  return (
    <div
      ref={line}
      className="release-rating"
      data-lookup={reserved}
      role={card ? undefined : "status"}
    >
      {result ? (
        <EditionStamp rating={result} compact={!!card} />
      ) : (
        <>
          {score ? <span>{String(score) + "% on AniList"}</span> : null}
          {pending && (
            <span className="rating-check">
              {card && score ? "Checking MAL…" : "Checking edition…"}
            </span>
          )}
          {!pending && !score && <span>Rating unavailable</span>}
        </>
      )}
    </div>
  );
}

export function EditionStamp({ rating, compact = false }: { rating: Rating; compact?: boolean }) {
  const score = rating.mean.toFixed(2) + "/10";
  const votes = rating.votes.toLocaleString("en-US") + (rating.votes === 1 ? " vote" : " votes");
  const source = score + " on MyAnimeList";
  return (
    <>
      <a
        ref={restoreStoryFocus}
        title={compact ? source : undefined}
        aria-label={compact ? score + " MAL · MyAnimeList" : undefined}
        href={"https://myanimelist.net/anime/" + String(rating.id)}
        target="_blank"
        rel="noreferrer"
      >
        {compact ? score + " MAL" : source}
      </a>
      <span>{votes}</span>
    </>
  );
}
