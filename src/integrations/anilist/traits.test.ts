import { expect, it } from "vitest";
import fall from "../../../tests/fixtures/discover/fall.json";
import { mediaSchema } from "./media";

const sample = fall.data.Page.media[0];
const safe = { rank: 50, isMediaSpoiler: false, isGeneralSpoiler: false };
function credit(id: number, role: string) {
  return { role, node: { id } };
}

it("only exposes explicitly spoiler-safe strong tags and distinguishes style from theme", () => {
  const anime = mediaSchema.parse({
    ...sample,
    tags: [
      { name: "Isekai", ...safe },
      { name: "CGI", ...safe },
      { name: "CGI", ...safe },
      { name: "Full CGI", ...safe, isGeneralSpoiler: true },
      { name: "Stop Motion", ...safe, isMediaSpoiler: true },
      { name: "Rotoscoping", ...safe, isMediaSpoiler: null },
      { name: "Chibi", ...safe, isGeneralSpoiler: null },
      { name: "Mystery", ...safe, rank: 49 },
      { name: "Comedy", ...safe, rank: null },
      { name: "Adventure", rank: 91, isMediaSpoiler: false },
    ],
  });
  expect(anime.safeTags).toEqual(["Isekai", "CGI"]);
  expect(anime.traits?.styleTags).toEqual(["CGI"]);
  expect(anime.features["Tag: Adventure"]).toBe(0.91);
  expect(anime.features["Tag: Stop Motion"]).toBeUndefined();
});

it("separates writers by role on each release without changing existing ranking features", () => {
  const studios = {
    nodes: [
      { id: 42, name: "Paper" },
      { id: 42, name: "Paper" },
    ],
  };
  const baseline = mediaSchema.parse({ ...sample, studios: { nodes: [{ name: "Paper" }] } });
  const anime = mediaSchema.parse({
    ...sample,
    studios,
    staff: {
      edges: [
        credit(12, "Original Creator"),
        credit(14, "Series Composition"),
        credit(12, "Script"),
        credit(12, "Script (ep 4)"),
        credit(18, "Script (eps 3, 6-10)"),
        credit(12, "Original Creator"),
        credit(30, "Original Character Design"),
        credit(31, "Script (English)"),
        credit(32, "Script Supervisor"),
        null,
        { role: "Script", node: null },
      ],
    },
  });
  expect(anime.traits).toEqual({
    studioIds: [42],
    authorIds: [12],
    compositionIds: [14],
    screenplayIds: [12, 18],
    styleTags: [],
  });
  expect(anime.features).toEqual(baseline.features);
  expect(baseline.traits).toBeUndefined();
  expect(mediaSchema.parse({ ...sample, staff: null }).traits).toBeUndefined();
});

it("bounds credited IDs and never attributes a non-positive ID", () => {
  const anime = mediaSchema.parse({
    ...sample,
    studios: { nodes: [{ name: "Paper", id: 0 }] },
    staff: {
      edges: [
        credit(-1, "Script"),
        ...Array.from({ length: 20 }, (_, i) => credit(i + 1, "Script")),
      ],
    },
  });
  expect(anime.traits?.studioIds).toEqual([]);
  expect(anime.traits?.screenplayIds).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
});

it("shows a nudity advisory only for explicit spoiler-safe catalog evidence", () => {
  for (const [name, spoiler, expected] of [
    ["Nudity", false, true],
    ["Ecchi", false, undefined],
    ["Nudity", true, undefined],
  ] as const) {
    const anime = mediaSchema.parse({
      ...sample,
      genres: ["Ecchi"],
      tags: [{ ...safe, name, isMediaSpoiler: spoiler }],
    });
    expect(anime.nudity).toBe(expected);
  }
});
