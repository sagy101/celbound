// Run against the current private installation. Detached exports are the owner's to erase.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inWorktree } from "../src/lib/in-worktree.ts";
import { matchesBinding } from "../src/features/research/binding.ts";
import { researchControl, scope, type ResearchControl } from "../src/features/research/model.ts";
import {
  acceptsScope,
  checkRatingConsent,
  researchEvent,
  type ResearchEvent,
} from "../src/features/research/events.ts";
import { shortcutConsent } from "../src/features/research/shortcut-event.ts";
import { analyzeResearch } from "../src/features/research/analysis.ts";

type Interval = ResearchControl["intervals"][number];
const day = 86_400_000;
const rows = " FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid";

// Never select the outcome, vote, title, episode, ranking order or other label here.
const metadata = z.strictObject({
  key: z.string(),
  version: z.literal(1),
  id: z.uuid(),
  at: z.int().nonnegative(),
  interval: z.uuid(),
  scope,
  bytes: z.int().positive(),
  section: z.string().nullable(),
  kind: z.enum([
    "actions",
    "tracking",
    "exposure",
    "ranking",
    "search",
    "streaming",
    "shortcut-consent",
    "shortcut",
    "provider",
    "replay",
  ]),
  decision: z.string().nullable(),
  edition: z.hash("sha256").nullable(),
  observation: z.string().nullable(),
});

// Consent can change during one period. Use insertion order even when timestamps tie.
function countShortcutLookups(events: z.infer<typeof metadata>[]) {
  let count = 0;
  let decision: { enabled: boolean; at: number } | undefined;
  for (const event of events) {
    if (event.kind === "shortcut-consent") {
      if (!event.decision) throw Error("Missing shortcut consent");
      const payload = shortcutConsent.parse(JSON.parse(event.decision));
      if (JSON.stringify(payload) !== event.decision) throw Error("Noncanonical decision");
      decision = { enabled: payload.enabled, at: event.at };
    } else if (event.kind === "shortcut") {
      if (!decision?.enabled || decision.at > event.at) throw Error("Outside shortcut consent");
      count++;
    }
  }
  return decision && count;
}

function summarize(interval: Interval, events: z.infer<typeof metadata>[], now: number) {
  const { since, until, expiresAt, gaps, archive, interactions, count } = interval;
  const cutoff = until ?? now;
  if (since > cutoff || cutoff > now || now >= expiresAt || events.length !== count)
    throw Error("Invalid observation window");
  const editions = new Set<string>();
  let excluded = 0,
    repeated = 0,
    mature14 = 0,
    mature30 = 0,
    views = 0;
  let bytes = 0;
  let firstAt = cutoff,
    lastAt = since;
  for (const event of events) {
    bytes += event.bytes;
    firstAt = Math.min(firstAt, event.at);
    lastAt = Math.max(lastAt, event.at);
    if (
      event.at < since ||
      event.at > cutoff ||
      event.at >= expiresAt ||
      ((event.scope === "archive" || event.section === "archive") && !archive) ||
      !acceptsScope(event) ||
      (event.scope === "providers" && !interval.providers) ||
      (event.scope === "interactions" && !interactions)
    )
      throw Error("Outside consent");
    if (event.kind === "ranking") {
      if (event.edition === null) excluded++;
      else if (editions.has(event.edition)) repeated++;
      else editions.add(event.edition);
    }
    if (
      event.kind === "exposure" &&
      (event.observation === "dwell" || event.observation === "action")
    ) {
      views++;
      if (event.at + 14 * day <= cutoff) mature14++;
      if (event.at + 30 * day <= cutoff) mature30++;
    }
  }
  if (interval.bytes !== undefined && bytes !== interval.bytes) throw Error("Incomplete interval");
  // Publication counts are upper bounds. Family independence and later starts are unproven.
  return {
    since,
    until,
    expiresAt,
    archive,
    interactions,
    providers: interval.providers ?? false,
    shortcutLookups: countShortcutLookups(events),
    gaps,
    count,
    firstAt: count ? firstAt : null,
    lastAt: count ? lastAt : null,
    editions: editions.size,
    excluded,
    repeated,
    independentGroups: null,
    developmentUpperBound: Math.min(20, editions.size),
    views,
    mature14,
    mature30,
    confirmationReady: false,
  };
}

function readiness(db: DatabaseSync, intervals: Interval[], now: number, projectOnly: boolean) {
  const groups = new Map(intervals.map((i) => [i.id, new Array<z.infer<typeof metadata>>()]));
  const query = db.prepare(
    `SELECT key, length(cast(value AS blob)) AS bytes,
    value ->> '$.payload.section' AS section, value ->> '$.version' AS version,
    value ->> '$.id' AS id, value ->> '$.at' AS at, value ->> '$.interval' AS interval,
    value ->> '$.scope' AS scope, value ->> '$.payload.kind' AS kind,
    CASE WHEN value ->> '$.payload.kind' = 'shortcut-consent' THEN value -> '$.payload' END AS decision,
    CASE WHEN ? THEN NULL ELSE value ->> '$.payload.edition' END AS edition,
    CASE WHEN ? THEN NULL ELSE value ->> '$.payload.observation.type' END AS observation` + rows,
  );
  let events = 0;
  for (const row of query.iterate(Number(projectOnly), Number(projectOnly))) {
    const event = metadata.parse(row);
    const group = groups.get(event.interval);
    if (!group || event.key !== "research/event/" + event.id) throw Error("Unbound event");
    group.push(event);
    events++;
  }
  const active = intervals.find((i) => i.until === null);
  return {
    version: 1,
    active: !!active,
    events,
    activeScopes: active
      ? scope.options.filter((s) => s === "library" || s === "seasonal" || active[s])
      : [],
    intervals: intervals.map((i) => summarize(i, groups.get(i.id) ?? [], now)),
  };
}

function publish(output: string, data: string, files: Record<string, string>, recheck: () => void) {
  const parent = dirname(output);
  const stat = lstatSync(parent);
  if (
    resolve(output) !== output ||
    realpathSync(parent) !== parent ||
    inWorktree(parent) ||
    output.startsWith(data + sep) ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o7777) !== 0o700
  )
    throw Error("Unsafe destination");
  mkdirSync(output, { mode: 0o700 });
  try {
    const write = (name: string, text: string) => {
      writeFileSync(join(output, name), text, { flag: "wx", mode: 0o600, flush: true });
    };
    const sums = Object.entries(files).map(([name, text]) => {
      write(name, text);
      return createHash("sha256").update(text).digest("hex") + "  " + name + "\n";
    });
    recheck();
    write("SHA256SUMS", sums.join(""));
  } catch (error) {
    rmSync(output, { recursive: true });
    throw error;
  }
}

async function report(db: DatabaseSync, data: string, output?: string, since?: number) {
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
  // A later period's opening library could disclose a decision after the review cutoff.
  const query = db.prepare(
    since === undefined && output
      ? "SELECT value FROM kv WHERE key='research/control'"
      : `SELECT CASE WHEN json_type(value,'$.intervals')='array'
       THEN json_set(value,'$.intervals',json((SELECT json_group_array(json_remove(i.value,'$.members'))
         FROM json_each(kv.value,'$.intervals') AS i))) END AS value
       FROM kv WHERE key='research/control'`,
  );
  const raw = query.get()?.value;
  const control =
    raw === undefined ? null : researchControl.parse(JSON.parse(z.string().parse(raw)));
  const intervals = control?.intervals ?? [];
  function recheck() {
    if (
      raw !== query.get()?.value ||
      (control && !matchesBinding(data, control.binding)) ||
      intervals.some((i) => i.expiresAt <= Date.now())
    )
      throw Error("Consent changed");
  }
  recheck();
  const now = Date.now();
  const summary = readiness(db, intervals, now, since !== undefined);
  if (since !== undefined) {
    const selected = intervals.filter((i) => i.since === since);
    const [period] = selected;
    if (!period || selected.length !== 1) throw Error("Select one period");
    const { project } = await import("../src/features/research/projection.ts");
    const result = await project(db, period, now);
    db.exec("COMMIT");
    recheck();
    if (output) {
      if (!result.files || result.summary.remaining) throw Error("Incomplete cohort");
      publish(output, data, result.files, recheck);
    }
    return result.summary;
  }
  if (!output) {
    db.exec("COMMIT");
    recheck();
    return summary;
  }
  if (!control || (!summary.events && !intervals.some((i) => i.members?.length)))
    throw Error("No evidence");
  const starts = new Map(intervals.map((i) => [i.id, i.since]));
  const events: ResearchEvent[] = [];
  for (const row of db.prepare("SELECT value" + rows).iterate()) {
    const value = z.string().parse(row.value);
    const event = researchEvent.parse(JSON.parse(value));
    // Reject duplicate JSON keys that could disagree with SQLite's metadata projection.
    if (JSON.stringify(JSON.parse(value)) !== value) throw Error("Noncanonical event");
    const start = starts.get(event.interval);
    if (start === undefined) throw Error("Unbound event");
    checkRatingConsent(event, start);
    events.push(event);
  }
  db.exec("COMMIT");
  const analysis = intervals.map((i) =>
    analyzeResearch(
      events.filter((e) => e.interval === i.id),
      i.until ?? now,
      i.gaps,
      i.members,
    ),
  );
  publish(
    output,
    data,
    {
      "events.jsonl": events.map((event) => JSON.stringify(event) + "\n").join(""),
      "analysis.json": JSON.stringify(analysis) + "\n",
      "manifest.json":
        JSON.stringify({
          version: 1,
          revision: control.revision,
          intervals,
          events: events.length,
        }) + "\n",
    },
    recheck,
  );
  return { version: 1, exported: events.length, detached: true };
}

async function main(args: string[]) {
  const [mode, directory, third, fourth] = args;
  const output = mode === "project" ? fourth : third;
  if (
    !directory ||
    !(
      (mode === "readiness" && args.length === 2) ||
      (mode === "export" && args.length === 3 && output) ||
      (mode === "project" &&
        third &&
        /^\d+$/.test(third) &&
        (args.length === 3 || (args.length === 4 && fourth)))
    )
  )
    throw Error("Invalid arguments");
  const data = realpathSync(directory);
  const file = join(data, "tracktv.sqlite");
  const info = lstatSync(file);
  if (
    data !== resolve(directory) ||
    !info.isFile() ||
    info.nlink !== 1 ||
    info.uid !== process.getuid?.()
  )
    throw Error("Invalid installation");
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    return await report(db, data, output, mode === "project" ? Number(third) : undefined);
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch {
  console.error(
    "Cannot validate current research or destination. Check readiness, projection evidence, consent and the private output directory. See docs/recommendation-research.md.",
  );
  process.exitCode = 1;
}
