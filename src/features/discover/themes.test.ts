import { expect, it } from "vitest";
import { animeThemes } from "./themes";

it("combines anime-specific tags with genres in bookmark order, once each", () => {
  expect(animeThemes(["Fantasy", "Adventure"], ["Isekai", "Fantasy", "Other"])).toEqual([
    "Isekai",
    "Adventure",
    "Fantasy",
  ]);
});

it("only offers supported genres and leaves unverified tags out", () => {
  expect(animeThemes(["Comedy", "Drama", "For You"])).toEqual(["Comedy", "Drama"]);
  expect(animeThemes(["Animation"])).toEqual([]);
});
