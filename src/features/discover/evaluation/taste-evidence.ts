import { updateProfile } from "../../../domain/taste/profile";
import type { RankingInput } from "../../../integrations/anthropic/client";
import { validateFeedback, type Snapshot } from "./snapshot";

type Signal = Snapshot["events"][number];
const day = 86400000;

function contributes(s: Signal, trait: string) {
  return s.weight !== 0 && (s.features[trait] ?? 0) > 0;
}

function inTrendWindow(s: Signal, cutoff: number) {
  return s.at > cutoff - 365 * day;
}

// Each family has one vote per window. Contradictions within a family cancel.
function direction(signals: Signal[]) {
  const votes = new Map<number, number>();
  for (const { family, weight } of signals) {
    if (family === undefined) continue;
    const vote = Math.sign(weight);
    const prior = votes.get(family);
    votes.set(family, prior === undefined || prior === vote ? vote : 0);
  }
  if (votes.size < 2) return null;
  return { sum: [...votes.values()].reduce((sum, v) => sum + v, 0), count: votes.size };
}

function recentTrend(signals: Signal[], cutoff: number) {
  const boundary = cutoff - 90 * day;
  const recent = direction(signals.filter((s) => s.at > boundary));
  const past = direction(signals.filter((s) => s.at <= boundary && inTrendWindow(s, cutoff)));
  if (recent === null || past === null) return "unknown";
  // Compare the exact difference of means to ±1/2 before division.
  const delta = 2 * (recent.sum * past.count - past.sum * recent.count);
  const scale = past.count * recent.count;
  if (delta >= scale) return "rising";
  if (delta <= -scale) return "falling";
  return "steady";
}

function support(signals: Signal[]) {
  const groups = new Set(signals.flatMap((s) => (s.family === undefined ? [] : [s.family])));
  if (!groups.size) return "unknown";
  if (groups.size < 3) return "low";
  return groups.size < 5 ? "medium" : "high";
}

function dominantSources(events: Signal[], cutoff: number) {
  type Kind = Signal["source"] | NonNullable<Signal["manualKind"]>;
  const groups = new Map<Kind, Signal[]>();
  for (const event of events) {
    const kind = event.manualKind ?? event.source;
    const group = groups.get(kind);
    if (group) group.push(event);
    else groups.set(kind, [event]);
  }
  const profiles = Array.from(groups, ([kind, group]) => ({
    kind,
    weights: updateProfile(undefined, group, cutoff).weights,
  }));
  return (trait: string, context: number) => {
    const amounts = profiles.map(({ kind, weights }) => ({
      kind,
      amount: Math.abs(weights[trait] ?? 0),
    }));
    const [leader, second] = amounts.toSorted((a, b) => b.amount - a.amount);
    if (!leader) return "unknown";
    // Independent additions of equal contributions can differ by rounding.
    const runnerUp = Math.max(Math.abs(context), second?.amount ?? 0);
    if (leader.amount - runnerUp <= leader.amount * 1e-9) return "unknown";
    return leader.kind;
  };
}

// Only the selected preference names and coarse labels can leave the evaluator.
export function tasteEvidence(input: RankingInput, { events, cutoff, context }: Snapshot) {
  validateFeedback(events);
  const dominant = dominantSources(events, cutoff);
  return input.preferences.map(([trait, weight]) => {
    const signals = events.filter((s) => contributes(s, trait));
    const undated = context?.[trait] ?? 0;
    const conflict = undated * weight < 0 || signals.some((s) => s.weight * weight < 0);
    const kind = conflict ? "mixed" : dominant(trait, undated);
    const magnitude =
      kind === "mixed" || Math.abs(weight) < 5 ? 0 : Math.min(5, Math.round(Math.abs(weight) / 5));
    return {
      trait,
      strength: Math.sign(weight) * magnitude,
      support: support(signals),
      evidence: kind,
      trend: recentTrend(signals, cutoff),
    };
  });
}

// A known label can reflect just the grouped subset of signals. Count
// selected preferences with gaps separately from genuinely sparse evidence.
export function familyCoverage(
  preferences: ReturnType<typeof tasteEvidence>,
  { events, cutoff }: Snapshot,
) {
  const counts = {
    completeSupport: 0,
    completeTrend: 0,
    supportWithMissingFamily: 0,
    trendWithMissingFamily: 0,
  };
  const ungrouped = events.filter((s) => s.family === undefined);
  for (const { trait, support, trend } of preferences) {
    const missing = ungrouped.filter((s) => contributes(s, trait));
    if (missing.length) counts.supportWithMissingFamily++;
    else if (support !== "unknown") counts.completeSupport++;
    if (missing.some((s) => inTrendWindow(s, cutoff))) counts.trendWithMissingFamily++;
    else if (trend !== "unknown") counts.completeTrend++;
  }
  return counts;
}

export function tastePreferences(
  entries: ReturnType<typeof tasteEvidence>,
  arm: "strength" | "support" | "trend",
) {
  return entries.map(({ trait, strength, support, evidence, trend }) => {
    if (arm === "strength") return { trait, strength };
    const backed = { trait, strength, support, evidence };
    return arm === "support" ? backed : { ...backed, trend };
  });
}
