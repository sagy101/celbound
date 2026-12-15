import { expect, it } from "vitest";
import { remakeLabels } from "./remake-labels";

const first = { name: "Lantern", firstAirDate: "1984-04-11" };
const last = { name: "Lantern", firstAirDate: "2026-10-21" };
const literal = { name: "Lantern (1984)", firstAirDate: "2025-04-11" };

it("keeps literal titles and qualifies only the conflicting year", () => {
  const shows = [first, last, literal];
  for (const order of [shows, shows.toReversed()]) {
    expect(shows.map(remakeLabels(order))).toEqual([
      "Lantern (1984-04-11)",
      "Lantern (2026)",
      "Lantern (1984)",
    ]);
  }
});

it("compares labels across whitespace, casing and full-width punctuation", () => {
  const reserved = { ...literal, name: "  LANTERN   （１９８４） " };
  const labels = remakeLabels([first, last, reserved]);
  expect(labels(first)).toBe("Lantern (1984-04-11)");
  expect(labels(reserved)).toBe(reserved.name);
});

it("uses complete dates for remakes from the same year even without another year", () => {
  const later = { ...first, firstAirDate: "1984-05-01" };
  for (const shows of [
    [first, later],
    [first, later, last],
  ]) {
    const label = remakeLabels(shows);
    expect([label(first), label(later)]).toEqual(["Lantern (1984-04-11)", "Lantern (1984-05-01)"]);
  }
});

it("keeps a literal full date distinct when the year is also taken", () => {
  const reserved = { name: "Lantern (1984-04-11)", firstAirDate: null };
  const shows = [first, last, literal, reserved];
  const labels = shows.map(remakeLabels(shows));
  expect(new Set(labels).size).toBe(4);
  expect(labels[0]).toContain("1984-04-11");
  expect(labels[3]).toBe(reserved.name);
});

it.each([null, "", "0000-01-01", "1984-02-31", "1984", "1984-01"])(
  "labels an unknown premiere %j without guessing a date",
  (firstAirDate) => {
    const unknown = { name: first.name, firstAirDate };
    const shows = [first, unknown];
    expect(shows.map(remakeLabels(shows))).toEqual(["Lantern (1984)", "Lantern"]);
  },
);

it("keeps original labels when there is no distinguishing evidence", () => {
  for (const shows of [
    [first],
    [first, { ...first }],
    [
      { ...first, firstAirDate: null },
      { ...first, firstAirDate: null },
    ],
  ]) {
    expect(shows.map(remakeLabels(shows))).toEqual(shows.map((show) => show.name));
  }
});
