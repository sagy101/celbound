import { deferred } from "../../lib/deferred";
import { useLayoutEffect, useMemo } from "react";
import type { DiscoverCard, DiscoverData } from "../discover/types";
import type { Rating } from "../../integrations/mal/client";
import type { ReadRating } from "./ReleaseRating";

type Args = [animeId: number, tmdbId: number, key: string];
interface Job {
  args: Args;
  reply: ReturnType<typeof deferred<Rating | null>>;
  signal?: AbortSignal | undefined;
}
const identity = (...args: Args) => args.join("/");

// Keep one slot free for the open story. Only this mounted edition shares
// completed scores. A changed mapping or withdrawn key retires the old read.
export function releaseReader(read: ReadRating) {
  const results = new Map<string, Promise<Rating | null>>();
  const waiting: Job[] = [];
  const listeners = new Map<string, Set<(rating: Rating) => void>>();
  function subscribe(anime: number, tv: number, key: string, notify: (value: Rating) => void) {
    const id = identity(anime, tv, key);
    const group = listeners.get(id) ?? new Set<(rating: Rating) => void>();
    listeners.set(id, group);
    group.add(notify);
    return () => {
      group.delete(notify);
      if (!group.size) listeners.delete(id);
    };
  }
  let active = 0;
  function advance() {
    while (active < 2 && waiting.length) {
      const next = waiting[0];
      if (!next || (next.signal && active > 0)) return;
      waiting.shift();
      const { args, reply, signal } = next;
      const id = identity(...args);
      if (signal?.aborted || results.get(id) !== reply.promise) {
        if (results.get(id) === reply.promise) results.delete(id);
        reply.resolve(null);
        continue;
      }
      active++;
      function finish(value: Rating | null) {
        const current = results.get(id) === reply.promise;
        if (!value && current) results.delete(id);
        reply.resolve(current ? value : null);
        if (current && value)
          listeners.get(id)?.forEach((notify) => {
            notify(value);
          });
        active--;
        advance();
      }
      void read(...args).then(finish, () => {
        finish(null);
      });
    }
  }
  function lookup(anime: number, tv: number, key: string, signal?: AbortSignal) {
    const args: Args = [anime, tv, key];
    if (signal?.aborted) return Promise.resolve(null);
    const id = identity(...args);
    const previous = results.get(id);
    if (previous) {
      const index = waiting.findIndex((job) => job.reply.promise === previous);
      const job = waiting[index];
      if (job) {
        if (!signal) {
          delete job.signal;
          waiting.splice(index, 1);
          waiting.unshift(job);
          advance();
        } else if (job.signal?.aborted) job.signal = signal;
      }
      return previous;
    }
    const reply = deferred<Rating | null>();
    results.set(id, reply.promise);
    if (signal) waiting.push({ args, reply, signal });
    else waiting.unshift({ args, reply });
    advance();
    return reply.promise;
  }
  function retain(cards: DiscoverCard[]) {
    const valid = new Set(
      cards.map((card) => identity(card.id, card.tmdbId, card.ratingKey ?? "")),
    );
    for (const id of results.keys()) if (!valid.has(id)) results.delete(id);
  }
  return { card: lookup, story: lookup, subscribe, retain };
}

export function useReleaseReader(
  rate: ReadRating | undefined,
  data: DiscoverData,
  archive: DiscoverCard[],
) {
  const reader = useMemo(() => (rate ? releaseReader(rate) : undefined), [rate]);
  useLayoutEffect(() => {
    reader?.retain([
      ...data.picks,
      ...(data.categoryPicks ?? []),
      ...data.sequels,
      ...data.upcoming,
      ...archive,
    ]);
  }, [reader, data, archive]);
  return { card: reader?.card, story: reader?.story, subscribe: reader?.subscribe };
}
