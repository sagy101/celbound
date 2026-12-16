import { expect, it } from "vitest";
import type { HistoryGroup } from "./csv";
import { indexResolutions } from "./history";

const showName = "Fictional Glass Moon";
const key = JSON.stringify(["myepisodes", showName, 1]);
const group: HistoryGroup = {
  key,
  showName,
  source: "myepisodes",
  sourceSeason: 1,
  entries: [],
};
const ignore = { key, action: "ignore" } as const;

it("identifies an unknown decision by position without printing the rejected title", () => {
  const stale = { ...ignore, key: JSON.stringify(["myepisodes", "Fictional Lost Sun", 2]) };
  expect(() => indexResolutions([group], [stale])).toThrow(
    new Error("Unknown or duplicate resolution key at decision 1."),
  );
});

it("does not echo a malformed key after a valid decision", () => {
  const malformed = { ...ignore, key: "Fictional raw title" };
  expect(() => indexResolutions([group], [ignore, malformed])).toThrow(
    new Error("Unknown or duplicate resolution key at decision 2."),
  );
});

it("identifies the duplicate decision without printing its private key", () => {
  expect(() => indexResolutions([group], [ignore, ignore])).toThrow(
    new Error("Unknown or duplicate resolution key at decision 2."),
  );
});

it("keeps the original key for a valid decision", () => {
  expect(indexResolutions([group], [ignore]).get(key)).toEqual(ignore);
});
