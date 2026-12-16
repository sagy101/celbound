import type { SearchResult } from "./choice";
import { useEffect, useState } from "react";
import type { SearchHit } from "../show/types";
import type { SearchTitle } from "../show/library-views";

export function libraryMatches(
  shows: SearchResult<SearchTitle>[],
  query: string,
): SearchResult<SearchHit>[] {
  if (!query) return [];
  const term = query.toLowerCase();
  return shows
    .filter((show) =>
      [show.name, show.originalName].some((title) => title.toLowerCase().includes(term)),
    )
    .map((show) => ({ ...show, inLibrary: true }));
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

type Lookup = { query: string; attempt: number } & (
  { kind: "ready"; hits: SearchResult<SearchHit>[] } | { kind: "error" }
);
export function useSearchResults(
  query: string,
  search: (query: string) => Promise<SearchResult<SearchHit>[]>,
) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<Lookup | null>(null);
  const enough = Array.from(graphemes.segment(query)).length >= 2;
  useEffect(() => {
    if (!enough) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void search(query).then(
        (hits) => {
          if (active) setResponse({ query, attempt, kind: "ready", hits });
        },
        () => {
          if (active) setResponse({ query, attempt, kind: "error" });
        },
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, search, attempt, enough]);
  const result = response?.query === query && response.attempt === attempt ? response : null;
  // Returning to a term starts a new lookup, even after a one-letter detour.
  if (response && !result) setResponse(null);
  return {
    enough,
    result,
    retry: () => {
      setAttempt(attempt + 1);
    },
  };
}
