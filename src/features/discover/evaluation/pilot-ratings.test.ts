import { expect, it } from "vitest";
import { comparisonBallots } from "./inputs";
import { pilot } from "./pilot";
import { pilotKey } from "./pilot-key";
import { publicationSignature } from "./publication-signature";
import { freeze, prepare, type Snapshot } from "./snapshot";
import { sample } from "./synthetic";

function edition(caseId: number, age = 0) {
  const s = sample();
  s.caseId = caseId;
  const at = s.cutoff - age;
  for (const c of s.candidates) {
    c.anilistAt = at;
    c.mal = { mean: 8.2, votes: 900, at };
  }
  return s;
}

async function publication(s: Snapshot) {
  const saved = freeze([s]);
  const [ballot] = await comparisonBallots(saved);
  const [slots] = saved.slots;
  if (!ballot || !slots) throw Error("Missing fictional ballot");
  const key = pilotKey(s, slots, ballot.input);
  const signature = publicationSignature(key, s, ballot.input, prepare(s));
  return { saved, key, signature };
}

it.each(["votes", "mean", "missing MAL", "undated AniList"])(
  "rejects simultaneous rating conflicts before collapsing identical ballots (%s)",
  async (change) => {
    const a = await publication(edition(1));
    const copy = edition(2);
    const rival = copy.candidates.at(-1);
    if (!rival?.mal) throw Error("Missing fictional rival");
    if (change === "votes") rival.mal.votes = 1250;
    if (change === "mean") rival.mal.mean = 8.3;
    if (change === "missing MAL") delete rival.mal;
    if (change === "undated AniList") delete rival.anilistAt;
    const b = await publication(copy);
    expect(b.key).toBe(a.key);
    expect.soft(b.signature).not.toBe(a.signature);
    const pair = [a.saved, b.saved];
    for (const order of [pair, pair.toReversed()])
      await expect(pilot(order)).rejects.toThrow(/publication time/);
  },
);

it("accepts identical ratings observed at different valid times", async () => {
  const a = await publication(edition(1));
  const b = await publication(edition(2, 50));
  expect(b.signature).toBe(a.signature);
  expect((await pilot([b.saved, a.saved])).manifest).toEqual(a.saved);
});

function aliasEdition(caseId: number, alias: number, mean: number) {
  const s = edition(caseId);
  // Offset the popularity gap between titles 202 and 203. They tie at 8.00
  // under raw MAL, while AniList gives them distinct scores.
  s.context = { "Tag: 1": Math.expm1(Math.log1p(200) / 100 - Math.log1p(100) / 100) };
  for (const c of s.candidates) {
    if (!c.mal) throw Error("Missing fictional rating");
    c.mal.mean = 6;
    if (c.id === 12) c.mal.mean = 9.9;
    if (c.id === 3) c.mal.mean = 8;
    if (c.id === 2) {
      c.id = alias;
      c.mal.mean = mean;
    }
  }
  return s;
}

it("rejects a release alias that breaks a MAL tie despite an identical pilot ballot", async () => {
  const a = await publication(aliasEdition(1, 2, 8));
  const b = await publication(aliasEdition(2, 56, 8));
  expect(b.key).toBe(a.key);
  expect.soft(b.signature).not.toBe(a.signature);
  const pair = [a.saved, b.saved];
  for (const order of [pair, pair.toReversed()])
    await expect(pilot(order)).rejects.toThrow(/publication time/);
});

it("keeps the same release alias when a hundredth separates the MAL scores", async () => {
  const a = await publication(aliasEdition(1, 2, 7.99));
  const b = await publication(aliasEdition(2, 56, 7.99));
  expect(b.key).toBe(a.key);
  expect(b.signature).toBe(a.signature);
  expect((await pilot([b.saved, a.saved])).manifest).toEqual(a.saved);
});

it("preserves policy differences on unrated aliases within a mixed study", async () => {
  const a = sample();
  // Under the no-rating policy a popularity tie changes the visible order.
  a.context = { "Tag: 6": Math.expm1(Math.log1p(700) / 100 - Math.log1p(600) / 100) };
  const b = structuredClone(a);
  b.caseId = 2;
  const alias = b.candidates[6];
  if (!alias) throw Error("Missing fictional rival");
  alias.id = 56;
  const rated = edition(3);
  rated.context = { "Tag: Quiet": 3 };
  rated.publishedAt = a.cutoff + 15;
  const [first, second, last] = await Promise.all([
    publication(a),
    publication(b),
    publication(rated),
  ] as const);
  expect(last.key).not.toBe(first.key);
  expect(first.key).toBe(second.key);
  expect.soft(first.signature).not.toBe(second.signature);
  await expect(pilot([first.saved, second.saved, last.saved])).rejects.toThrow(/publication time/);
});
