import { expect, it } from "vitest";
import { episodeSelector, safeLink } from "./episode-url";

const origin = "https://paper.example";
const base = origin + "/volumes/list";
const watch = origin + "/volumes/player";

it.each([
  ["ep=2&lang=sub", 2],
  ["audio=dub&episode=09", 9],
  ["season=1&e=10&audio=sub", 10],
  ["EP=007&LANG=dub", 7],
  ["s=02&ep=12345", 12345],
] as const)("preserves the site's exact safe URL for %s", (query, number) => {
  const href = watch + "?" + query;
  expect(safeLink("player?" + query, base)).toBe(href);
  expect(safeLink(href, origin)).toBe(href);
  expect(episodeSelector(href)).toBe(number);
});

it.each([
  "/play/119/3",
  "/volumes/player?sid=season-69&eid=1782",
  "/show?id=abc_12&title=paper-flowers",
  "/video?video=mirror_72&v=4",
])("keeps %s without treating an ID as an episode number", (path) => {
  expect(safeLink(path, base)).toBe(origin + path);
  expect(episodeSelector(origin + path)).toBeUndefined();
});

it.each([
  "ep=3&EP=3",
  "ep=3&episode=4",
  "e=2&%65p=3",
  "ep=3&s=1&season=2",
  "season=2&season=2",
  "ep=3&lang=sub&audio=dub",
  "ep=3&lang=sub&LANG=sub",
  "audio=sub",
  "lang=sub&eid=3",
  "ep=3&lang=other",
  "ep=3&audio=eng",
  "ep=-3&lang=sub",
  "ep=0&audio=sub",
  "ep=123456&lang=dub",
  "ep=3a&audio=sub",
  "ep=3&session=ignored",
  "ep=3&next=elsewhere",
  "ep=3&id=" + "a".repeat(65),
  "ep=3#other",
])("rejects unsafe or ambiguous query selectors in %s", (query) => {
  const href = watch + "?" + query;
  expect(safeLink(href, base)).toBeNull();
  expect(episodeSelector(href)).toBeUndefined();
});

it.each([
  "//other.example/player?ep=3",
  "http://paper.example/player?ep=3",
  "https://visitor@paper.example/player?ep=3",
  "#episode",
])("requires same-origin public links for %s", (href) => {
  expect(safeLink(href, base)).toBeNull();
});
