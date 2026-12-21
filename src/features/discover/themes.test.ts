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

it("offers Ecchi only for an explicit genre or verified tag", () => {
  expect(animeThemes(["Romance", "Ecchi"], ["Ecchi"])).toEqual(["Romance", "Ecchi"]);
  expect(animeThemes(["Comedy"], ["Ecchi"])).toEqual(["Comedy", "Ecchi"]);
  expect(animeThemes(["Romance", "Comedy"], ["Fan Service", "Ecchi Comedy"])).toEqual([
    "Romance",
    "Comedy",
  ]);
});
