import type { pairedReport } from "./paired-report";
import type { report } from "./report";

type Summary = Awaited<ReturnType<typeof report>>;

function metric(value: number | null) {
  return value === null ? "—" : value.toFixed(3);
}

function quantity(n: number, unit: string, plural = unit + "s") {
  return String(n) + " " + (n === 1 ? unit : plural);
}

function creditLoss(n: number) {
  return n
    ? ` ${quantity(n, "order")} lost credit because fewer than two picks survived filtering.`
    : "";
}

function row(label: string, scores: Summary["personalized"] | null) {
  if (!scores) return `| ${label} | 0 | — | — | — |`;
  return `| ${label} | ${String(scores.count)} | ${metric(scores.hits)} | ${metric(scores.topOne)} | ${metric(scores.mrr)} |`;
}

export function comparison(
  { paired, uncertainty: { groups, interval } }: Pick<Summary, "paired" | "uncertainty">,
  direction = "from paired local to replay",
) {
  const difference = paired
    ? `The change in mean reciprocal rank ${direction} was ${metric(paired.deltaMRR)} (${quantity(paired.wins, "win")}, ${quantity(paired.ties, "tie")}, ${quantity(paired.losses, "loss", "losses")}).`
    : "No paired starts were available.";
  const precision = interval
    ? `Exploratory 95% interval [${metric(interval.low)}, ${metric(interval.high)}] across ${quantity(groups, "group")} (${quantity(interval.resamples, "bootstrap sample")}, seed ${String(interval.seed)}).`
    : `95% interval unavailable with ${quantity(groups, "group")}. At least two are needed.`;
  return difference + " " + precision;
}

function agreement(o: Summary["orders"]) {
  if (!o.casesWithUsedOrders) return "No recorded order was used to compare the lists.";
  return `Of ${quantity(o.shownWithUsedOrders, "slot")} shown using recorded orders, ${String(o.sharedWithLocal)} also appeared locally. Every used order matched the local list in ${String(o.alwaysUnchanged)} of ${quantity(o.casesWithUsedOrders, "snapshot")} with a used order.`;
}

function stability(o: Summary["orders"]) {
  if (!o.repeatedSnapshots) return "No snapshot had two or more used orders to compare.";
  return `Final lists varied in ${String(o.varyingSnapshots)} of ${quantity(o.repeatedSnapshots, "snapshot")} with at least two used orders. This compares visible picks in order after exclusions, omitting local fallbacks.`;
}

function fixedProfile(f: Summary["fixedProfile"]) {
  if (f.evidence === "ambiguous starting profile")
    return "The earliest publications disagree on the starting profile. The fixed comparison is unavailable.";
  return `Compare later editions against the first profile, keeping each edition’s catalog and exclusions. Of ${quantity(f.coverage.laterSnapshots, "later snapshot")}, ${quantity(f.updated.count, "paired start")} qualified. The updated profile won ${String(f.wins)}, tied ${String(f.ties)} and lost ${String(f.losses)}. Hit rate change ${metric(f.deltaHitRate)}. Mean reciprocal rank change ${metric(f.deltaMRR)}.`;
}

export function markdown(summary: Summary) {
  const { coverage: c, orders: o } = summary;
  const feedback = summary.feedback.map(
    (s) =>
      `| ${s.withheld} | ${String(s.snapshotsWithSignal)} | ${String(s.updated.count)} | ${metric(s.deltaHitRate)} | ${metric(s.deltaMRR)} |`,
  );
  return `# Discover · offline replay v${String(summary.version)}

**Inconclusive.** Keep the current policy. This replay tests prediction of a first manual start within 14 days. ${summary.limits}

## Coverage

${quantity(c.snapshots, "snapshot")}, ${String(c.noStart)} without a start. Of ${quantity(summary.personalized.count, "start")} eligible for scoring, ${String(c.shortlisted)} reached the shortlist and ${String(c.outsideShortlist)} missed it.
Other starts included ${String(c.missingCatalog)} missing from the catalog, ${String(c.missingMapping)} without a mapping, ${String(c.excluded)} excluded, ${quantity(c.sequel, "reserved sequel")} and ${quantity(c.stale, "stale entry", "stale entries")}.

## Final six

| Ranking | Starts | Hit rate | First place rate | Mean reciprocal rank |
|---|---:|---:|---:|---:|
${row("Popularity", summary.popularity)}
${row("Without taste", summary.control)}
${row("Local personalized", summary.personalized)}
${row("Local with 2–6 candidates", summary.smallPools)}
${row("Paired local", summary.pairedLocal)}
${row("Replay including fallback", summary.replayed)}
${row("Used orders only", summary.usedOrders)}

${comparison(summary)}
Each start counts once after averaging its draws. Overlapping follow-up windows and shared candidate titles stay together. Groups can still share viewer preferences.

## Recorded orders

${summary.recording ? "Requested variant " + summary.recording.arm + ". Receipt SHA-256 · " + summary.recording.receipt : "No independent request receipt supplied."}

Across all snapshots, ${quantity(o.draws, "recorded draw")} yielded ${quantity(o.valid, "valid order")}. The published lists used ${quantity(o.used, "model order")} and ${quantity(o.fallbacks, "local fallback")}.${creditLoss(o.uncredited)} ${quantity(o.unchanged, "final list")} matched local exactly.
${agreement(o)}
${stability(o)}
Fallbacks included ${quantity(o.timeout, "timeout")}, ${quantity(o.transport, "transport error")}, ${quantity(o.invalid, "invalid order")}, ${quantity(o.budget, "budget stop")} and ${quantity(o.shorter, "shorter list")}.
This replay made ${quantity(summary.apiCalls, "API call")} and cost $${summary.costUsd.toFixed(2)}.

## Feedback

Each difference compares the updated local ranking with the same cases after withholding the listed dated signal. Undated context stays fixed. A dash means no observations.

| Withheld | Snapshots with signal | Scored starts | Hit rate change | Mean reciprocal rank change |
|---|---:|---:|---:|---:|
${feedback.join("\n")}

## Fixed starting profile

${fixedProfile(summary.fixedProfile)}

Manifest SHA-256 · \`${summary.sha256}\`

Outcomes SHA-256 · \`${summary.outcomesHash}\``;
}

type Paired = Awaited<ReturnType<typeof pairedReport>>;

function captureTable(capture: Paired["capture"]) {
  if (!capture) return "Original provider costs, latency and identity are unverified.";
  const usd = (amount: number) => "$" + (amount / 1e9).toFixed(9);
  const { accounting, incumbent, challenger } = capture;
  const lines = [incumbent, challenger].map((r) =>
    [
      r.arm,
      r.model,
      r.effort,
      r.attempts,
      r.valid,
      r.timeouts,
      r.invalid,
      r.transport,
      r.uncertain,
      r.inputTokens,
      r.outputTokens,
      r.p50Ms,
      r.p95Ms,
      usd(r.chargedNanoUsd),
    ].join(" | "),
  );
  return `## Original capture

| Policy | Model | Effort | Calls | Valid | Timeout | Invalid | Transport | Uncertain | Input tokens | Output tokens | p50 ms | p95 ms | Estimated cost |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${lines.map((line) => "| " + line + " |").join("\n")}

The entire run across ${quantity(capture.policies, "policy", "policies")} recorded ${quantity(accounting.attempts, "call")} and an estimated ${usd(accounting.chargedNanoUsd)} against ${usd(accounting.reservedNanoUsd)} reserved. Token totals exclude uncertain calls, which retain their full reservation. Latency includes failed attempts. These local measurements cannot authenticate the provider or verify an invoice.

Capture summary SHA-256 · ${capture.sha256}`;
}

function projectionTable(rows: NonNullable<Paired["costs"]>) {
  const usd = (amount: number | null) => (amount === null ? "—" : "$" + amount.toFixed(6));
  const lines = rows.map((r) =>
    [
      r.arm,
      usd(r.usdPer1000Attempts),
      usd(r.usdPer1000Valid),
      usd(r.usdPer30DaysAtFiveDaily),
      usd(r.usdPer30DaysAtCooldown),
    ].join(" | "),
  );
  return `## Projected cost in USD

| Policy | Per 1,000 attempts | Per 1,000 valid orders | 30 days at five paid refreshes daily | 30 days at cooldown |
|---|---:|---:|---:|---:|
${lines.map((line) => "| " + line + " |").join("\n")}

Each estimate includes failed attempts and the full reservation for each uncertain call. A dash means no valid orders. The 30-day projections use the measured average for 150 attempts and the one-hour cooldown maximum of 720 attempts per library. Actual use may be lower.`;
}

export function pairedMarkdown(summary: Paired) {
  const { incumbent: a, challenger: b, contrast } = summary;
  const table = (
    group: typeof summary.pools.small,
  ) => `| Ranking | Starts | Hit rate | First place rate | Mean reciprocal rank |
|---|---:|---:|---:|---:|
${row("Paired local", group.local)}
${row("Incumbent · " + a.arm, group.incumbent)}
${row("Challenger · " + b.arm, group.challenger)}

${comparison(group, "for " + b.arm + " minus " + a.arm)}`;
  return `# Discover · ${b.arm} minus ${a.arm}

**Inconclusive.** Keep the current policy. This comparison estimates prediction of a first manual start within 14 days. It cannot establish that either policy caused a start or improved continued viewing.

${quantity(summary.snapshots, "snapshot")}, ${quantity(summary.ballots, "ballot")} and ${quantity(summary.eligibleStarts, "eligible start")}. Only eligible starts with a ballot contribute to the tables. Local fallbacks count as served. Each start has equal weight after averaging ${quantity(summary.drawsPerBallot, "draw")} per policy.

${summary.schedule ? "The receipts identify one run with rotating policy order." : "Order of provider calls is unverified for these earlier receipts."}

## All pools combined

${table({ ...summary, incumbent: a.scores, challenger: b.scores })}

## Where requests differ

Across all ballots the two policies produced ${quantity(contrast.changedRequests, "changed request")} and ${quantity(contrast.identicalRequests, "identical request")}. Differences on identical inputs can reflect sampling or service conditions. Only changed requests enter this table, including their fallbacks.

${table(contrast)}

## When both orders were used

This sensitivity check keeps ${quantity(contrast.bothUsed.matchedDraws, "matched draw")} from changed requests where both policies used the model order on the same repetition. Failures can be systematic. Keep the full comparison above for decisions.

${table(contrast.bothUsed)}

## 2–6 eligible candidates

${table(summary.pools.small)}

## 7 or more eligible candidates

${table(summary.pools.large)}

Shared titles and overlapping observation windows stay together. Groups can still share viewer preferences.

Across all ballots, ${a.arm} used fallback on ${String(a.fallbacks)} of ${quantity(a.attempts, "draw")}.${creditLoss(a.uncredited)} ${b.arm} used fallback on ${String(b.fallbacks)} of ${quantity(b.attempts, "draw")}.${creditLoss(b.uncredited)}
This offline replay made 0 API calls and cost $0.00.

${captureTable(summary.capture)}${summary.costs ? "\n\n" + projectionTable(summary.costs) : ""}

Manifest SHA-256 · ${summary.sha256}

Labels SHA-256 · ${summary.labelsHash}

Incumbent receipt SHA-256 · ${a.receipt}

Challenger receipt SHA-256 · ${b.receipt}`;
}
