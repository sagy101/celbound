import { expect, it } from "vitest";
import { episode, series } from "../show/components/catalog-fixture";
import { viewingTarget } from "./viewing-target";

const today = "2026-12-15";
const title = "夜の駅";
const addedAt = "2026-12-01T10:00:00.000Z";

function collection() {
  return series(title, {
    addedAt,
    episodes: [
      episode(11, { seasonNumber: 2, episodeNumber: 1, name: "Return" }),
      episode(5, { airDate: "2027-01-02" }),
      episode(4, { name: "Crossing" }),
      episode(6, { seasonNumber: 0 }),
      episode(7, { seasonNumber: 0, airDate: "2026-12-16" }),
      episode(8, { airDate: null }),
      episode(1, { watched: true }),
      episode(3, { watched: true }),
      episode(2, { tmdbId: 22, name: "The gap", airDate: today, source: "crunchyroll" }),
      episode(12, { seasonNumber: 2, episodeNumber: 2, airDate: "2026-12-18" }),
      episode(9, { airDate: "2026-12-28" }),
    ],
  });
}

it("keeps an untracked preview separate from a tracked show with no dated episodes", () => {
  expect(viewingTarget(null, today, 1, 99)).toBeNull();
  const undated = series(title, { addedAt, episodes: [episode(1, { airDate: null })] });
  expect(viewingTarget(undated, today)).toEqual({
    title,
    addedAt,
    episode: null,
    upcoming: null,
    completed: false,
  });
});

it("keeps the earliest gap and next air date stable when the library changes", () => {
  const show = collection();
  const before = structuredClone(show);
  const target = viewingTarget(show, today);
  expect(target).toEqual({
    title,
    addedAt,
    episode: { id: 22, season: 1, episode: 2, name: "The gap" },
    upcoming: "2026-12-18",
    completed: false,
  });
  expect(show).toEqual(before);
  for (const row of show.episodes) {
    row.name = "Updated";
    row.watched = true;
  }
  expect(target?.episode?.name).toBe("The gap");
  expect(viewingTarget(show, today)?.episode).toBeNull();
});

it("scopes both the gap and earliest future date to the selected season", () => {
  const show = collection();
  expect(viewingTarget(show, today, 1)?.upcoming).toBe("2026-12-28");
  expect(viewingTarget(show, today, 2)).toMatchObject({
    episode: { id: 11, season: 2, episode: 1, name: "Return" },
    upcoming: "2026-12-18",
  });
  expect(viewingTarget(show, today, 3)).toMatchObject({ episode: null, upcoming: null });
  expect(viewingTarget(show, today, 0)).toMatchObject({ episode: null, upcoming: null });
});

it.each(["paused", "dropped"] as const)("keeps a %s show at its gap", (status) => {
  const show = { ...collection(), status, manualStatus: status };
  expect(viewingTarget(show, today)).toMatchObject({ episode: { id: 22 }, inactive: true });
  expect(show.manualStatus).toBe(status);
});

it("respects deliberate choices and rewatches without changing the future date", () => {
  const show = collection();
  expect(viewingTarget(show, today, undefined, 4)?.episode?.name).toBe("Crossing");
  expect(viewingTarget(show, today, 1, 3)).toMatchObject({
    episode: { id: 3, season: 1, episode: 3, name: "Chapter 3" },
    watched: true,
    upcoming: "2026-12-28",
  });
});

it.each([999, 11, 6, 8, 5])("never substitutes another episode for invalid ID %i", (id) => {
  expect(viewingTarget(collection(), today, 1, id)).toMatchObject({
    episode: null,
    upcoming: "2026-12-28",
  });
});

it("excludes specials and retains a number without inventing a title on the air date", () => {
  const show = series(title, {
    status: "plan",
    episodes: [episode(10, { seasonNumber: 0 }), episode(1, { name: "", airDate: today })],
  });
  expect(viewingTarget(show, today, undefined, 10)?.episode).toBeNull();
  expect(viewingTarget(show, "2026-12-14")).toMatchObject({ episode: null, upcoming: today });
  expect(viewingTarget(show, today)).toMatchObject({
    episode: { id: 1, season: 1, episode: 1, name: "" },
    upcoming: null,
  });
});

it.each(["completed", "caught-up"] as const)("retains %s without a rewatch", (status) => {
  const show = series(title, { status, episodes: [episode(1, { watched: true })] });
  expect(viewingTarget(show, today)).toMatchObject({
    episode: null,
    upcoming: null,
    completed: status === "completed",
  });
});

it.each([undefined, 1])(
  "preserves the first gap but flags disputed coordinates in scope %s",
  (season) => {
    const show = collection();
    show.episodes.unshift(episode(23, { episodeNumber: 2, watched: true, airDate: null }));
    expect(viewingTarget(show, today, season)).toMatchObject({
      episode: { id: 22, name: "The gap" },
      ambiguous: true,
    });
    expect(viewingTarget(show, today, 2)?.ambiguous).toBeFalsy();
  },
);
