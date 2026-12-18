import { expect, it } from "vitest";
import { changeResearch, researchStatus } from "../../research/store.server";
import { completePlayback } from "../../show/playback-tracking";
import { changeEpisode } from "../../show/tracking";
import { requireShow } from "../../show/library";
import { undoWatchChange } from "../../show/watch-undo";
import { watchProvenance } from "../../show/watch-provenance";
import { observations } from "../library-taste";
import { clock, expose, id, library, read } from "./measurement-fixture";

function finish(episode: number) {
  return completePlayback(
    {
      showId: id,
      addedAt: requireShow(id).addedAt,
      season: 1,
      episode,
      episodeId: episode,
      intent: "episode",
      changedAt: null,
      undoRevision: null,
    },
    "estimated",
  );
}

it("withholds manual finish and continuation credit for an automatic finale", () => {
  expose();
  clock(1);
  library(2);
  changeEpisode(1, true);
  clock(2);
  const before = researchStatus().count;
  const { undoToken, milestone } = finish(2);
  expect(milestone).toBe("completed");
  expect(read().total).toMatchObject({
    starts14: { hits: 1 },
    continuation30: { hits: 0, excluded: 1 },
    feedback: { completions30: 0 },
  });
  const { events } = observations([requireShow(id)], [], new Map(), watchProvenance());
  expect(events.map((e) => e.weight)).toEqual([1]);
  if (!undoToken) throw Error("Expected Undo");
  expect(undoWatchChange(undoToken).restored).toBe(1);
  expect(researchStatus()).toMatchObject({ count: before, gaps: 0 });
});

it("keeps automatic starts and correction history out of manual tracking and preserves origin across erasure", () => {
  expose();
  clock(1);
  library();
  const before = researchStatus().count;
  finish(1);
  expect(read().total).toMatchObject({
    starts14: { hits: 0, excluded: 1 },
    feedback: { completions30: 0 },
  });
  const { undoToken } = changeEpisode(1, false);
  if (!undoToken) throw Error("Expected Undo");
  undoWatchChange(undoToken);
  expect(researchStatus()).toMatchObject({ count: before, gaps: 2 });
  changeResearch({ action: "delete", revision: researchStatus().revision });
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
  expect(requireShow(id).episodes[0]).toMatchObject({ watched: true, source: "estimated" });
});
