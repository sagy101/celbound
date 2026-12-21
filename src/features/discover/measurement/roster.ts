import { useEffect, useRef, useMemo } from "react";
import type { DiscoverCard } from "../types";
import type { Theme } from "../themes";
import { reportView, type OnView } from "./observe";
import type { Roster } from "./exposure";

export type { Roster };
export type OnRoster = (issue: string, print: Roster) => Promise<void> | void;

// Omission is the original For You opening. The server normalizes it on write.
function currentSpread(theme: Theme | undefined, page: number) {
  if (theme && (theme !== "For You" || page !== 1)) return { theme, page };
}

export function useSeasonMeasurement(
  send: OnView | undefined,
  theme: Theme,
  page: number,
): OnView | undefined {
  return useMemo(() => {
    const spread = currentSpread(theme, page);
    if (!send || !spread) return send;
    return (view) => send({ ...view, spread });
  }, [send, theme, page]);
}

// Observe committed lists, independently of card visibility. Only Show more
// increases the limit on a mounted list. A restored page starts at its saved size.
export function useRoster(
  send: OnRoster | undefined,
  issue: string | null | undefined,
  section: Roster["section"],
  items: DiscoverCard[],
  lead: boolean,
  limit: number | null = null,
  filtered = false,
  theme?: Theme,
  page = 1,
) {
  const prior = useRef<{ issue: string; key: string; limit: number | null } | null>(null);
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    if (!issue || !send) return;
    const spread = currentSpread(theme, page);
    const print = {
      section,
      ids: items.map((c) => c.id),
      lead: lead && items.length > 0,
      limit,
      filtered: theme ? theme !== "For You" : filtered,
      ...(spread && { spread }),
    };
    const key = JSON.stringify(print);
    const previous = prior.current?.issue === issue ? prior.current : null;
    if (previous?.key === key) return;
    const kind = !previous
      ? "surfaced"
      : limit !== null && previous.limit !== null && limit > previous.limit
        ? "revealed"
        : "revised";
    prior.current = { issue, key, limit };
    // Keep successive revisions in order. The bound reporter rechecks consent at dispatch.
    pending.current = pending.current.then(() => reportView(() => send(issue, { ...print, kind })));
  }, [send, issue, section, items, lead, limit, filtered, theme, page]);
}
