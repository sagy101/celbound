import { expect, it } from "vitest";
import { advanceWindow, readWindow, type Publication } from "./pilot-window";
import { digest, freeze } from "./snapshot";
import { sample } from "./synthetic";

const original = digest([1, 1]);
const changed = digest([1, 2]);

function issue(at: number, familiesHash?: string, ballot = at): Publication {
  const s = sample();
  return {
    key: digest([ballot]),
    signature: digest([ballot, "signature"]),
    saved: freeze([{ ...s, caseId: at, publishedAt: s.cutoff + at }]),
    mappings: new Map(),
    ...(familiesHash === undefined ? {} : { familiesHash }),
  };
}

function open(first: Publication) {
  const result = advanceWindow(undefined, first, () => first.saved);
  if (!result) throw Error("Expected an open window");
  return readWindow(result.contents, ["case-" + first.key + ".json"]);
}

it("preserves the original window digest when no family evidence is configured", () => {
  const first = issue(1);
  const legacy = {
    version: 1,
    files: [[first.key, first.saved.sha256]],
    bindings: [],
    at: sample().cutoff + 1,
    signature: first.signature,
  };
  expect(open(first)).toStrictEqual(legacy);
  expect(advanceWindow(undefined, first, () => first.saved)?.contents).toBe(
    JSON.stringify({ window: legacy, sha256: digest(legacy) }) + "\n",
  );
});

it("pins the trusted mapping across a restart and a repeated ballot", () => {
  const first = issue(1, original);
  const second = advanceWindow(open(first), issue(2, original, 1), () => first.saved);
  if (!second) throw Error("Expected a repeated ballot");
  expect(second.fresh).toBe(false);
  const saved = readWindow(second.contents, ["case-" + first.key + ".json"]);
  expect(saved.familiesHash).toBe(original);
  expect(() => advanceWindow(saved, issue(3, changed), () => first.saved)).toThrow(/family/i);
});

it.each([
  [undefined, original],
  [original, undefined],
  [original, changed],
] as const)(
  "rejects adding, removing or changing evidence on a duplicate (%#)",
  (before, after) => {
    const first = issue(1, before);
    const previous = open(first);
    expect(() => advanceWindow(previous, issue(2, after, 1), () => first.saved)).toThrow(/family/i);
  },
);

it("checks a tie at the closing publication but ignores later changes", () => {
  const first = issue(1, original);
  let previous = open(first);
  const names = ["case-" + first.key + ".json"];
  for (let n = 2; n <= 20; n++) {
    const next = issue(n, original);
    const result = advanceWindow(previous, next, () => first.saved);
    if (!result) throw Error("Window closed early");
    names.push("case-" + next.key + ".json");
    previous = readWindow(result.contents, names);
  }
  expect(() => advanceWindow(previous, issue(20, changed), () => first.saved)).toThrow(/family/i);
  expect(advanceWindow(previous, issue(21, changed), () => first.saved)).toBeNull();
});
