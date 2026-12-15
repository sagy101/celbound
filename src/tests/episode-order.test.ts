import { expect, it } from "vitest";
import { isAiredRegular, isReadyEpisode } from "../domain/episode-order";

const episode = { seasonNumber: 1, airDate: "2026-12-12", watched: false };

it("makes an episode ready on its air date and keeps it ready afterward", () => {
  expect(isReadyEpisode(episode, "2026-12-11")).toBe(false);
  expect(isReadyEpisode(episode, "2026-12-12")).toBe(true);
  expect(isReadyEpisode(episode, "2026-12-13")).toBe(true);
});

it("excludes specials and undated episodes, and distinguishes a watched choice from a gap", () => {
  const today = "2026-12-12";
  expect(isAiredRegular({ ...episode, seasonNumber: 0 }, today)).toBe(false);
  expect(isAiredRegular({ ...episode, airDate: null }, today)).toBe(false);
  const watched = { ...episode, watched: true };
  expect(isAiredRegular(watched, today)).toBe(true);
  expect(isReadyEpisode(watched, today)).toBe(false);
});
