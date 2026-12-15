import { expect, it } from "vitest";
import { comparisonBallots } from "./inputs";
import { countCatalogs, signedOrder } from "./order-ballots";
import { countPairedGroups } from "./paired-interval";
import { localList } from "./replay";
import { digest, readFrozen } from "./snapshot";
import { tradeoffScreen } from "./tradeoff-screen";

it("freezes eight distinct fictional catalogs and their contender identities without outcomes", async () => {
  const screen = tradeoffScreen();
  const { manifest, references } = screen;
  expect(Object.keys(screen).sort()).toEqual(["manifest", "references"]);
  expect(readFrozen(JSON.stringify(manifest))).toEqual(manifest);
  expect(tradeoffScreen()).toEqual(screen);
  expect(references).toHaveLength(8);
  expect(countPairedGroups(manifest, manifest.cases, new Map())).toBe(8);
  const ballots = await comparisonBallots(manifest);
  expect(ballots).toHaveLength(8);
  expect(countCatalogs(ballots.map(({ input }) => input))).toBe(8);
  for (const [i, snapshot] of manifest.cases.entries()) {
    const reference = references[i];
    if (!reference) throw Error("Missing fictional pair");
    expect(Object.keys(reference).sort()).toEqual(["caseId", "clean", "conflict"]);
    expect(reference.caseId).toBe(snapshot.caseId);
    expect(snapshot.candidates).toHaveLength(10);
    expect(
      new Set(snapshot.candidates.flatMap((candidate) => candidate.genres)).size,
    ).toBeGreaterThan(6);
    expect(new Set(manifest.slots[i])).toEqual(new Set(snapshot.candidates.map(({ id }) => id)));
    expect(await localList(snapshot)).toHaveLength(6);
  }
  expect(manifest.sha256).toBe("9ee49a7e555bb9f849b65b02cdae506206c40833304eb75473b38f45d9967d59");
  expect(digest(ballots.map(({ input }) => input))).toBe(
    "fac67257b2ad7cd5f53d42841ea743cf59df4dc4490a890e13f205840d8c9995",
  );
});

it("ties exactly the two contenders after preference encoding and balances competing evidence", async () => {
  const { manifest, references } = tradeoffScreen();
  let cleanEarlier = 0;
  const combinations = new Set<string>();
  for (const { index, input } of await comparisonBallots(manifest)) {
    const pair = references[index];
    const slots = manifest.slots[index];
    if (!pair || !slots) throw Error("Missing fictional pair");
    const scores = input.candidates.map((candidate) => {
      const matches = input.preferences.filter(([trait]) => candidate.traits.includes(trait));
      return {
        id: slots[candidate.slot - 1],
        candidate,
        score: matches.reduce((n, [, weight]) => n + weight, 0),
        positive: matches.filter(([, weight]) => weight > 0).length,
        negative: matches.filter(([, weight]) => weight < 0).map(([, weight]) => weight),
      };
    });
    const clean = scores.find((r) => r.id === pair.clean);
    const conflict = scores.find((r) => r.id === pair.conflict);
    if (!clean || !conflict) throw Error("Missing contender");
    expect(clean.positive).toBe(2);
    expect(clean.negative).toEqual([]);
    expect(conflict.positive).toBe(3);
    expect(conflict.negative).toHaveLength(1);
    expect(clean.score).toBeGreaterThan(0);
    expect(conflict.score).toBe(clean.score);
    expect(scores.filter((row) => row.score >= clean.score)).toHaveLength(2);
    expect(
      new Set(
        signedOrder(input)
          .slice(0, 2)
          .map((slot) => slots[slot - 1]),
      ),
    ).toEqual(new Set([pair.clean, pair.conflict]));
    if (clean.candidate.slot < conflict.candidate.slot) cleanEarlier++;
    expect(clean.candidate.recommended).not.toBe(conflict.candidate.recommended);
    expect(clean.candidate.quality).not.toBe(conflict.candidate.quality);
    combinations.add(
      JSON.stringify([
        clean.candidate.recommended,
        clean.candidate.quality > conflict.candidate.quality,
        conflict.negative,
      ]),
    );
  }
  expect(cleanEarlier).toBe(4);
  expect(combinations.size).toBe(8);
});
