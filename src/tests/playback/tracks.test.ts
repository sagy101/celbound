import { expect, it } from "vitest";
import { chooseTracks } from "../../domain/playback/tracks";

const defaults = { audio: "ja", subtitles: "en" };
it("matches actual tracks by language and keeps the first duplicate", () => {
  const choice = chooseTracks(defaults, ["en-US", "ja-JP", "ja"], ["eng", "he", "jpn"]);
  expect(choice.prompt).toBe(false);
  expect(choice.selected).toEqual(defaults);
  expect(choice.audio).toContainEqual({ value: "ja", index: 1 });
  expect(choice.audio).toHaveLength(3);
  expect(choice.subtitles).toEqual([
    { value: "off", index: -1 },
    { value: "en", index: 0 },
    { value: "he", index: 1 },
    { value: "ja", index: 2 },
  ]);
});
it("offers only exposed languages, file audio and Off, asking before substitution", () => {
  const choice = chooseTracks(defaults, ["und", "", "java"], ["und", "fr"]);
  expect(choice.prompt).toBe(true);
  expect(choice.audio).toEqual([{ value: "original", index: -1 }]);
  expect(choice.subtitles).toEqual([{ value: "off", index: -1 }]);
  expect(choice.selected).toEqual({ audio: "original", subtitles: "off" });
});
it("does not assume that a browser default is the original language", () => {
  expect(chooseTracks({ audio: "original", subtitles: "off" }, [], []).prompt).toBe(true);
  expect(chooseTracks({ audio: "he", subtitles: "off" }, ["heb"], []).prompt).toBe(false);
});
