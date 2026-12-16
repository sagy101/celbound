import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { z } from "zod";
import { feedbackFor, type Feedback } from "./follow-up.ts";
import { conflict, receiptKey, view, type View } from "./receipt.ts";

const day = 86400000;
const date = (at: number) => new Date(at).toISOString().slice(0, 10);

function readView(row: Record<string, SQLOutputValue>, asOf: number) {
  const entry = view.parse(JSON.parse(z.string().parse(row.value)));
  const published = entry.issue.slice(0, 10);
  if (
    row.key !== "discover/view/" + receiptKey(entry) ||
    entry.at > asOf ||
    (published !== date(entry.at) && published !== date(entry.at - day)) ||
    entry.position > entry.publishedPosition ||
    (entry.lead && entry.position !== 1) ||
    (entry.fallback
      ? entry.requested !== "claude" || entry.served !== "local"
      : entry.served !== entry.requested)
  )
    throw Error("Invalid view");
  return { entry, published };
}

// These receipts have no randomized assignment. A later view cannot reset either clock.
export function retained(db: DatabaseSync, asOf: number, continuousSince?: number) {
  const rows = db.prepare(
    "SELECT key, value FROM kv WHERE key GLOB 'discover/view/*' ORDER BY key",
  );
  const picks: View[] = [];
  const archive: View[] = [];
  const firstPublicationDay = date(asOf - 89 * day);
  const expired = { picks: 0, archive: 0 };
  for (const row of rows.iterate()) {
    const { entry, published } = readView(row, asOf);
    if (published < firstPublicationDay) expired[entry.section]++;
    else (entry.section === "picks" ? picks : archive).push(entry);
  }
  const lookup = feedbackFor(db, asOf);
  const seasonal = firstViews(picks, lookup, expired.picks);
  const earlier = firstViews(archive, lookup, expired.archive);
  let titles = 0,
    tied = 0;
  // A quarter boundary can move the same series between sections.
  // Preserve the first clock even if the other section has earlier proof of membership.
  for (const [id, season] of seasonal.first) {
    const old = earlier.first.get(id);
    if (!old) continue;
    titles++;
    if (season.view.at === old.view.at) tied++;
    for (const [current, other, group] of [
      [season, old, seasonal],
      [old, season, earlier],
    ] as const) {
      if (current.view.at >= other.view.at) discard(group, id);
      else mergeMembership(current, other);
    }
  }
  // Resolve the original clock across both sections before excluding interrupted windows.
  // Filtering receipts earlier would promote a later view of the same title.
  const withheld = {
    seasonal: withhold(seasonal, continuousSince),
    archive: withhold(earlier, continuousSince),
  };
  return { seasonal, earlier, shared: { titles, tied }, withheld, firstPublicationDay };
}

type Section = ReturnType<typeof firstViews>;
function discard(group: Section, id: number) {
  group.first.delete(id);
  group.ambiguous.delete(id);
  group.repeated.delete(id);
  group.changed.delete(id);
}

function withhold(group: Section, since?: number) {
  if (since === undefined) return 0;
  const before = group.first.size;
  for (const [id, { view }] of group.first) if (view.at < since) discard(group, id);
  return before - group.first.size;
}

type Membership = Pick<NonNullable<Feedback>, "memberAt" | "readded">;

function mergeMembership(first: Membership, other: Membership) {
  if (other.memberAt !== undefined)
    first.memberAt = Math.min(first.memberAt ?? Infinity, other.memberAt);
  first.readded ||= other.readded;
}

function firstViews(views: View[], lookup: ReturnType<typeof feedbackFor>, expired: number) {
  const titles = new Map<
    number,
    { view: View; feedback: Feedback; mixedReceipts: boolean } & Membership
  >();
  const repeated = new Set<number>();
  const known = new Map<number, View["requested"]>();
  const changed = new Set<number>();
  const ambiguous = new Set<number>();
  for (const v of views.sort((a, b) => a.at - b.at)) {
    // A tied day's retained row depends on write order. Only compare known days.
    if (!v.ambiguous) {
      const request = known.get(v.tmdbId);
      if (request && request !== v.requested) changed.add(v.tmdbId);
      known.set(v.tmdbId, v.requested);
    }
    const feedback = lookup(v);
    const first = titles.get(v.tmdbId);
    if (!first) {
      titles.set(v.tmdbId, {
        view: v,
        feedback,
        mixedReceipts: false,
        memberAt: feedback?.memberAt,
        readded: feedback?.readded ?? false,
      });
      if (v.ambiguous) ambiguous.add(v.tmdbId);
    } else {
      repeated.add(v.tmdbId);
      // A later receipt can prove removal even when the first view predates
      // follow-up collection. Never backfill feedback or restart its clock.
      if (feedback) mergeMembership(first, feedback);
      // A tie may also straddle two publication dates around midnight.
      if (first.view.at === v.at) {
        if ((first.feedback === null) !== (feedback === null)) first.mixedReceipts = true;
        if (v.ambiguous || conflict(first.view, v)) ambiguous.add(v.tmdbId);
      }
    }
  }
  return { first: titles, ambiguous, expired, repeated, changed };
}
