import { generation } from "../research/visit";
export { invalidateResearchVisits as invalidateDiscoverEditions } from "../research/visit";
import type { Roster } from "./measurement/roster";
import type { OnView } from "./measurement/observe";

interface Issue<T> {
  generation: number;
  revision: string;
  expires: number;
  request: Promise<T>;
  data: T | null;
}

type Reporter = (issue: string, view: Parameters<OnView>[0] | Roster) => ReturnType<OnView>;

// Bind before the edition loads. A mounted reader may still receive an older
// response or retry an in-flight save after Settings invalidated its issue.
export function bindViewReporter(send: Reporter): Reporter {
  const captured = generation;
  return (issue, view) => {
    if (captured === generation) return send(issue, view);
  };
}

// One in-memory issue per signed-in document. Only a committed Discover mount can start ranking.
export function createEditionCache<T>() {
  let current: Issue<T> | null = null;
  function fresh(revision: string, now: number) {
    return current?.generation === generation &&
      current.revision === revision &&
      current.expires > now
      ? current
      : null;
  }
  return {
    peek(revision: string, now = Date.now()) {
      return fresh(revision, now)?.data ?? null;
    },
    get(revision: string, load: () => Promise<T>, now = Date.now()) {
      const existing = fresh(revision, now);
      if (existing) return existing.request;
      const issue: Issue<T> = {
        generation,
        revision,
        expires: now + 5 * 60_000,
        request: load(),
        data: null,
      };
      current = issue;
      void issue.request.then(
        (value) => {
          issue.data = value;
        },
        () => {
          if (current === issue) current = null;
        },
      );
      return issue.request;
    },
  };
}
