import { expect, it } from "vitest";
import { episode, series } from "../show/components/catalog-fixture";
import { episodeRequest, requestedTarget } from "./episode-request";

const today = "2026-12-15";
const show = series("River Station");
const choice = { id: 1, number: 1, addedAt: show.addedAt };
const request = { id: show.tmdbId, season: 1, choice };

it("checks a chosen rewatch against the tracked edition without moving the gap", () => {
  expect(requestedTarget(show, today, episodeRequest.parse(request))?.episode?.id).toBe(1);
  for (const input of [{ id: show.tmdbId }, { id: show.tmdbId, season: 1 }])
    expect(requestedTarget(show, today, episodeRequest.parse(input))?.episode?.id).toBe(2);
});
it.each([
  { ...request, season: undefined },
  { ...request, season: 0 },
  { ...request, choice: { ...choice, id: 0 } },
  { ...request, choice: { ...choice, number: 1.5 } },
  { ...request, choice: { ...choice, addedAt: "" } },
  { ...request, choice: { ...choice, title: "Other" } },
])("rejects malformed episode scope %j", (data) => {
  expect(episodeRequest.safeParse(data).success).toBe(false);
});
it.each([
  null,
  { ...show, addedAt: "2027" },
  { ...show, tmdbId: 8 },
  { ...show, episodes: [episode(2)] },
  { ...show, episodes: [episode(1, { episodeNumber: 2 })] },
  { ...show, episodes: [episode(1, { seasonNumber: 2 })] },
  { ...show, episodes: [episode(1, { airDate: null })] },
  { ...show, episodes: [episode(1, { airDate: "2027-01-01" })] },
  { ...show, episodes: [episode(1), episode(5, { episodeNumber: 1 })] },
])("withholds a stale, unavailable or ambiguous choice %#", (current) => {
  expect(requestedTarget(current, today, request)).toBeNull();
});
