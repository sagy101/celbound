import { expect, it } from "vitest";
import { deriveStarts } from "./derive-starts";
import { replay } from "./replay";
import { freeze, publicationTime, publishable, windowMs, type Frozen } from "./snapshot";
import { sample } from "./synthetic";

const edition = sample();
const at = edition.cutoff;
const other = {
  ...edition,
  caseId: 2,
  cutoff: at + 50,
  publishedAt: at + 100,
  candidates: edition.candidates.map((c) => ({ ...c, id: c.id + 100 })),
};
const frozen = freeze([other, edition]);
const through = at + 100 + windowMs;
function mark(time: number) {
  return {
    at: time,
    seasonNumber: 1,
    episodeNumber: 1,
    priorWatches: 0,
    source: "manual",
    action: "episode",
    undone: false,
  };
}
function evidence(input: Frozen = frozen, marks: Record<number, ReturnType<typeof mark>[]> = {}) {
  const series = new Set(input.cases.flatMap(publishable).flatMap((c) => c.tmdbId ?? []));
  return {
    version: 1,
    sha256: input.sha256,
    continuous: true,
    observedFrom: at,
    observedThrough: Math.max(...input.cases.map(publicationTime)) + windowMs,
    series: [...series].map((tmdbId) => ({ tmdbId, history: "new", marks: marks[tmdbId] ?? [] })),
  };
}
async function selected(marks: Record<number, ReturnType<typeof mark>[]>, input = frozen) {
  const { labels } = await deriveStarts(
    input,
    { ...evidence(input, marks), observedThrough: through + 100 },
    through + 100,
  );
  return labels.outcomes.map((row) => row.start?.id ?? null);
}
it("chooses by tap time before consulting ranks and never reallocates the runner-up", async () => {
  const f = freeze([edition]);
  const input = evidence(f, { 201: [mark(at + 100)], 212: [mark(at + 200)] });
  const result = await deriveStarts(f, input, through);
  expect((await replay(f, result.labels)).personalized.mrr).toBe(1);
  input.series.reverse();
  expect((await deriveStarts(f, input, through)).labels).toEqual(result.labels);
  expect(await selected({ 201: [mark(at + 200)], 212: [mark(at + 102)] })).toEqual([112, null]);
});
it("uses the edition alias, strict publication and inclusive 14-day boundary", async () => {
  expect(
    await selected({
      201: [mark(at)],
      202: [mark(at + 100)],
      203: [mark(through)],
      204: [mark(through + 1)],
    }),
  ).toEqual([103, 2]);
  expect(await selected({ 201: [mark(through + 1)] })).toEqual([null, null]);
  expect(
    await selected(
      { 201: [mark(through + 1)] },
      freeze([{ ...other, publishedAt: at + 101 }, edition]),
    ),
  ).toEqual([101, null]);
  expect(
    await selected({ 201: [mark(at + 101)] }, freeze([{ ...other, stale: [101] }, edition])),
  ).toEqual([null, 1]);
  const skipped = { ...other, events: [], candidates: other.candidates.slice(0, 1) };
  expect(await selected({ 201: [mark(at + 101)] }, freeze([skipped, edition]))).toEqual([
    101,
    null,
  ]);
});
it("excludes imports, bulk, prior viewing, re-adds and corrected watches, ignoring specials", async () => {
  const data = evidence(frozen, {
    201: [{ ...mark(at + 1), source: "import" }, mark(at + 3)],
    202: [mark(at + 3), { ...mark(at + 2), action: "bulk" }],
    203: [
      { ...mark(at + 4), undone: true },
      { ...mark(at + 5), priorWatches: 1 },
    ],
    204: [mark(at + 6)],
    205: [mark(at + 7)],
    206: [{ ...mark(at + 5), undone: true }, { ...mark(at + 4), seasonNumber: 0 }, mark(at + 8)],
    207: [{ ...mark(at + 1), episodeNumber: 0 }],
    208: [{ ...mark(at + 1), source: "crunchyroll" }],
  });
  for (const row of data.series) {
    if (row.tmdbId === 204) row.history = "prior";
    if (row.tmdbId === 205) row.history = "readded";
  }
  const { labels } = await deriveStarts(frozen, data, through);
  expect(labels.outcomes.map((row) => row.start?.id ?? null)).toEqual([null, 6]);
});
it("withholds unresolved earliest ties regardless of input order", async () => {
  await expect(selected({ 201: [mark(at + 1)], 202: [mark(at + 1)] })).rejects.toThrow(
    /ambiguous/i,
  );
  await expect(
    selected({ 201: [mark(at + 1), { ...mark(at + 1), episodeNumber: 2 }] }),
  ).rejects.toThrow(/ambiguous/i);
  expect(await selected({ 201: [mark(at + 3)], 202: [mark(at + 3)], 203: [mark(at + 1)] })).toEqual(
    [null, 3],
  );
});
it("requires the complete series set, honest times and a mature continuous sample", async () => {
  const input = evidence();
  const first = input.series[0];
  if (!first) throw Error("Missing sample series");
  for (const change of [
    { sha256: freeze([edition]).sha256 },
    { continuous: false },
    { observedFrom: at + 1 },
    { observedThrough: through - 1 },
    { observedThrough: through + 1 },
    { series: input.series.slice(1) },
    { series: [...input.series, first] },
    { series: [...input.series.slice(1), { ...first, tmdbId: 9090 }] },
    ...[
      mark(at - 1),
      mark(through + 1),
      { ...mark(at + 1), undone: undefined },
      { ...mark(at + 1), priorWatches: undefined },
    ].map((value) => ({
      series: [{ ...first, history: "prior", marks: [value] }, ...input.series.slice(1)],
    })),
  ])
    await expect(deriveStarts(frozen, { ...input, ...change }, through)).rejects.toThrow();
  const { labels } = await deriveStarts(frozen, input, through);
  expect(labels.outcomes.map((row) => row.start)).toEqual([null, null]);
});

it("keeps unrelated starts when one bulk edit or import covers multiple episodes", async () => {
  const first = mark(at + 10);
  const bulk = { ...first, action: "bulk" };
  for (const entry of [bulk, { ...first, source: "import" }]) {
    const marks = [entry, { ...entry, episodeNumber: 2 }];
    for (const group of [marks, marks.toReversed()]) {
      expect(await selected({ 201: [...group, mark(at + 20)], 202: [mark(at + 30)] })).toEqual([
        null,
        2,
      ]);
    }
  }
  for (const group of [
    [first, bulk, bulk],
    [bulk, bulk, first],
  ])
    await expect(selected({ 201: group })).rejects.toThrow(/ambiguous/i);
});

it("refuses simultaneous local editions competing for a start in either order", async () => {
  const a = { ...edition, events: [] },
    b = { ...a, caseId: 2, candidates: a.candidates.slice(0, 1) };
  for (const pair of [
    [a, b],
    [b, a],
  ])
    await expect(selected({ 201: [mark(at + 1)] }, freeze(pair))).rejects.toThrow(
      /publication time/,
    );
  const independent = { ...a, candidates: a.candidates.slice(1) };
  expect(
    await selected({ 201: [mark(at + 1)], 202: [mark(at + 3)] }, freeze([independent, b])),
  ).toEqual([2, 1]);
});

it("checks earlier membership across both samples but allows a first Add before the tap", async () => {
  const earlier = { ...edition, library: [201] };
  const marks = { 201: [mark(at + 110)] };
  for (const rows of [
    [earlier, other],
    [other, earlier],
  ]) {
    const input = freeze(rows);
    await expect(selected(marks, input)).rejects.toThrow(/membership/);
    const data = evidence(input, marks);
    for (const row of data.series) if (row.tmdbId === 201) row.history = "readded";
    expect(
      (await deriveStarts(input, data, through)).labels.outcomes.every((row) => !row.start),
    ).toBe(true);
  }
  const single = freeze([other]);
  await expect(
    deriveStarts(single, evidence(single, marks), through, freeze([earlier])),
  ).rejects.toThrow(/membership/);
  const added = { ...earlier, cutoff: at + 105 };
  expect(await selected(marks, freeze([added, other]))).toEqual([null, 101]);
});

it("checks membership against every selection cutoff of a simultaneous publication", async () => {
  const a = { ...edition, events: [], context: { "Tag: Quiet": 1 }, publishedAt: at + 95 };
  const b = { ...a, caseId: 2, cutoff: at + 90 };
  const added = { ...a, caseId: 3, cutoff: at + 50, library: [201], publishedAt: at + 55 };
  for (const cases of [
    [a, added, b],
    [b, added, a],
  ]) {
    await expect(selected({ 201: [mark(at + 100)] }, freeze(cases))).rejects.toThrow(/membership/);
  }
});

const member = { ...edition, caseId: 3, cutoff: at + 10, library: [201] };
const absent = { ...edition, caseId: 4, cutoff: at + 20, publishedAt: at + 40 };

it.each([{ dismissed: [1] }, { stale: [1] }, { candidates: edition.candidates.slice(1) }])(
  "checks membership even when the later issue cannot recommend the series",
  async (change) => {
    const gap = { ...absent, ...change, publishedAt: at + 21 };
    const marks = { 201: [mark(at + 30)] };
    for (const rows of [
      [edition, member, gap],
      [gap, member, edition],
    ]) {
      const input = freeze(rows);
      await expect(selected(marks, input)).rejects.toThrow(/membership/);
      const data = evidence(input, marks);
      for (const row of data.series) if (row.tmdbId === 201) row.history = "readded";
      expect(
        (await deriveStarts(input, data, through)).labels.outcomes.every((o) => !o.start),
      ).toBe(true);
    }
  },
);

it("keeps genuine starts if the Library entry stays or disappears after the tap", async () => {
  const stillHere = { ...absent, library: [201] };
  const marks = { 201: [mark(at + 30)] };
  expect(await selected(marks, freeze([edition, member, stillHere]))).toEqual([1, null, null]);
  const later = { ...absent, cutoff: at + 31 };
  expect(await selected(marks, freeze([later, member, edition]))).toEqual([null, null, 1]);
});

it("keeps an undone tap as membership evidence without giving it start credit", async () => {
  const marks = { 201: [{ ...mark(at + 5), undone: true }, mark(at + 30)] };
  await expect(selected(marks, freeze([edition, absent]))).rejects.toThrow(/membership/);
  expect(await selected(marks, freeze([edition, member]))).toEqual([1, null]);
});

it("requires strictly ordered membership, absence and start times", async () => {
  const marks = { 201: [mark(at + 30)] };
  for (const cutoff of [member.cutoff, at + 30]) {
    const tied = { ...absent, cutoff };
    expect(await selected(marks, freeze([edition, member, tied]))).toEqual([1, null, null]);
  }
});

it("checks an earlier manual tap even if it predates the credited selection", async () => {
  const input = freeze([edition, { ...absent, publishedAt: at + 21 }]);
  const corrected = { ...mark(at + 5), undone: true };
  const start = mark(at + 30);
  await expect(selected({ 201: [start, corrected] }, input)).rejects.toThrow(/membership/);
  const imported = { ...corrected, source: "import" };
  expect(await selected({ 201: [start, imported] }, input)).toEqual([null, 1]);
});
