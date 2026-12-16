import { day } from "./analysis-pace.ts";

interface History {
  tmdbId: number;
  removedAt: number | null;
  source: string | null;
  marksAt: { at: number; backlog: number }[];
  binge: boolean;
  progress: { status: string | null; watched: number } | null;
}

// Limit evidence to surviving marks in this observation interval. A backlog at
// the previous action is evidence of opportunity, never proof of access.
export function activity<T extends History>(members: T[], asOf: number) {
  const all = members
    .flatMap((m) => m.marksAt.map((mark) => ({ at: mark.at, id: m.tmdbId })))
    .sort((a, b) => a.at - b.at);
  const weeks = new Map<string, number>();
  for (const { at } of all) {
    const monday = new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * day)
      .toISOString()
      .slice(0, 10);
    weeks.set(monday, (weeks.get(monday) ?? 0) + 1);
  }
  function activeElsewhere(id: number, from: number, until: number) {
    let low = 0,
      high = all.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((all[mid]?.at ?? 0) <= from) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < all.length; i++) {
      const m = all[i];
      if (!m || m.at >= until) break;
      if (m.id !== id) return true;
    }
    return false;
  }
  const memberships = members.map(({ marksAt, ...member }) => {
    const gaps = marksAt.flatMap(({ at: from, backlog }, i) => {
      const next = marksAt[i + 1];
      const until = next?.at ?? member.removedAt ?? asOf;
      if (!backlog || until <= from) return [];
      return [
        {
          from,
          until,
          backlog,
          resumed: !!next,
          activeElsewhere: activeElsewhere(member.tmdbId, from, until),
        },
      ];
    });
    return { ...member, gaps };
  });
  const last = all.at(-1);
  const context = {
    sinceLastMarkMs: last ? asOf - last.at : null,
    marks: all.length,
    weeklyMarks: Object.fromEntries(weeks),
    activeSeries: new Set(all.map((m) => m.id)).size,
    bingedSeries: new Set(members.filter((m) => m.binge).map((m) => m.tmdbId)).size,
    unfinishedPlans: members.filter(
      (m) => m.removedAt === null && m.source && !m.progress?.watched && !m.progress?.status,
    ).length,
  };
  return { memberships, context };
}
