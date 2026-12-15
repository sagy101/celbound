interface Issue<T> {
  revision: string;
  expires: number;
  request: Promise<T>;
  data: T | null;
}

// One in-memory issue per signed-in document. Only a committed Discover mount can start ranking.
export function createEditionCache<T>() {
  let current: Issue<T> | null = null;
  function fresh(revision: string, now: number) {
    return current?.revision === revision && current.expires > now ? current : null;
  }
  return {
    peek(revision: string, now = Date.now()) {
      return fresh(revision, now)?.data ?? null;
    },
    get(revision: string, load: () => Promise<T>, now = Date.now()) {
      const existing = fresh(revision, now);
      if (existing) return existing.request;
      const issue: Issue<T> = { revision, expires: now + 5 * 60_000, request: load(), data: null };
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
