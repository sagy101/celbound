import { z } from "zod";
import { digest, publicationTime, readFrozen, type Frozen } from "./snapshot";

export const windowName = "case-window.json";
export const blockedName = "case-incomplete.json";
export const pendingName = "case-pending.json";
export const caseFile = /^case-[a-f0-9]{64}\.json$/;
export const maxWindowBytes = 192 * 1024;
const hash = z.hash("sha256");
const id = z.int().positive();
const entry = z.tuple([hash, hash]);
const state = z.strictObject({
  version: z.literal(1),
  files: z.array(entry).min(1).max(20),
  bindings: z.array(z.tuple([id, id])).max(4096),
  at: z.int().nonnegative(),
  signature: hash,
  familiesHash: hash.optional(),
});
type Window = z.infer<typeof state>;

export interface Publication {
  key: string;
  saved: Frozen;
  signature: string;
  familiesHash?: string;
  mappings: ReadonlyMap<number, number>;
}

// Capture files require a complete window before use. A single raw case must
// never look like an assembled manifest to the paid comparison command.
export function readCapture(text: string) {
  const { capture } = z.strictObject({ capture: z.json() }).parse(JSON.parse(text));
  const saved = readFrozen(JSON.stringify(capture));
  if (saved.cases.length !== 1) throw Error("Expected a single captured case");
  return saved;
}

export function readWindow(text: string, names: string[]) {
  if (Buffer.byteLength(text) > maxWindowBytes) throw Error("Pilot window too large");
  const record = z.strictObject({ window: state, sha256: hash }).parse(JSON.parse(text));
  const files = new Map(record.window.files);
  if (
    digest(record.window) !== record.sha256 ||
    files.size !== record.window.files.length ||
    new Set(names).size !== files.size ||
    names.length !== files.size ||
    [...files.keys()].some((key) => !names.includes("case-" + key + ".json")) ||
    new Map(record.window.bindings).size !== record.window.bindings.length
  )
    throw Error("Incomplete pilot window");
  return record.window;
}

// Publication time, not request start, closes the pilot. The last signature
// covers repeated ballots too, so even a tie between two repeats is checked.
export function advanceWindow(
  previous: Window | undefined,
  publication: Publication,
  readTied: () => Frozen,
) {
  const { key, saved, signature, mappings, familiesHash } = publication;
  const snapshot = saved.cases[0];
  if (!snapshot || saved.cases.length !== 1) throw Error("Missing pilot publication");
  const at = publicationTime(snapshot);
  if (previous?.files.length === 20 && at > previous.at) return null;
  // A repeated ballot retains its earliest evidence. Never mix family maps within a window.
  if (previous && previous.familiesHash !== familiesHash)
    throw Error("Pilot family mapping changed");
  if (previous && (at < previous.at || (at === previous.at && signature !== previous.signature)))
    throw Error("Ambiguous pilot publication");
  const files = new Map(previous?.files);
  const prior = files.get(key);
  // Match the offline tie break. Only an equivalent copy at the first
  // publication instant can replace a provisional representative.
  let replace = false;
  if (prior && previous?.at === at && prior !== saved.sha256) {
    const stored = readTied();
    const first = stored.cases[0];
    if (!first || stored.sha256 !== prior) throw Error("Missing original pilot case");
    replace =
      publicationTime(first) === at &&
      (snapshot.caseId < first.caseId ||
        (snapshot.caseId === first.caseId && saved.sha256.localeCompare(prior, "en-US") < 0));
  }
  if (!prior || replace) files.set(key, saved.sha256);
  const bindings = new Map(previous?.bindings);
  for (const [release, series] of mappings) {
    if (bindings.has(release) && bindings.get(release) !== series)
      throw Error("Conflicting pilot mapping");
    bindings.set(release, series);
  }
  const window = state.parse({
    version: 1,
    at,
    signature,
    files: [...files],
    bindings: [...bindings],
    ...(familiesHash === undefined ? {} : { familiesHash }),
  });
  const contents = JSON.stringify({ window, sha256: digest(window) }) + "\n";
  if (Buffer.byteLength(contents) > maxWindowBytes) throw Error("Pilot window too large");
  return { fresh: !prior, replace, contents };
}
