import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { exposureEvent } from "./exposure-event";

const issue = randomUUID();
const event = { kind: "exposure", issue, section: "picks" };
const card = { animeId: 1, tmdbId: 101, wildcard: false };
const extra = { ...card, categoryOnly: true, localFill: true };
const spread = { theme: "Sports", page: 1 };
const action = { ...card, type: "action", position: 1, lead: false, publishedPosition: 7, spread };

it("keeps the publication ceiling separate from the category budget", () => {
  const published = (originals: number, fills: number) =>
    exposureEvent.safeParse({
      ...event,
      observation: {
        type: "published",
        cards: [
          ...Array.from({ length: originals }, () => card),
          ...Array.from({ length: fills }, () => extra),
        ],
      },
    }).success;
  expect(published(18, 0)).toBe(true);
  expect(published(18, 26)).toBe(true);
  expect(published(19, 0)).toBe(false);
  expect(published(1, 27)).toBe(false);
});
it("accepts local category-only placement outside the core picks but never For You", () => {
  const observation = { ...action, ...extra, publishedPosition: 44 };
  expect(exposureEvent.safeParse({ ...event, observation }).success).toBe(true);
  for (const change of [
    { publishedPosition: 45 },
    { categoryOnly: undefined },
    { localFill: undefined },
    { position: 3 },
    { spread: undefined },
    { spread: { ...spread, page: 2 } },
    { spread: { theme: "For You", page: 1 } },
  ])
    expect(
      exposureEvent.safeParse({ ...event, observation: { ...observation, ...change } }).success,
    ).toBe(false);
});
it("only accepts non-lead, first-page archive category fills", () => {
  const archive = { ...event, section: "archive" };
  expect(exposureEvent.safeParse({ ...archive, observation: action }).success).toBe(true);
  for (const change of [
    { lead: true },
    { position: 3 },
    { spread: { ...spread, page: 2 } },
    { spread: { theme: "For You", page: 1 } },
    { ...extra },
  ])
    expect(
      exposureEvent.safeParse({ ...archive, observation: { ...action, ...change } }).success,
    ).toBe(false);
  expect(
    exposureEvent.safeParse({ ...event, section: "upcoming", observation: action }).success,
  ).toBe(false);
});

it("rejects non-local, interleaved or oversized category supplements on export", () => {
  const base = { ...card, publishedPosition: 1 };
  const filler = { ...extra, publishedPosition: 2 };
  const print = { type: "revised", spread, lead: false, filtered: true, limit: null };
  const valid = (cards: (typeof base | typeof filler)[]) =>
    exposureEvent.safeParse({ ...event, observation: { ...print, cards } }).success;
  expect(valid([base, filler])).toBe(true);
  expect(
    valid([
      { ...filler, publishedPosition: 1 },
      { ...base, publishedPosition: 2 },
    ]),
  ).toBe(false);
  expect(valid([base, filler, { ...base, publishedPosition: 3 }])).toBe(false);
  expect(
    exposureEvent.safeParse({
      ...event,
      section: "archive",
      observation: { ...action, publishedPosition: 51 },
    }).success,
  ).toBe(false);
});
