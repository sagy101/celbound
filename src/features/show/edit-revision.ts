import { createHash } from "node:crypto";
import { getDatabase } from "../../db/client";
import { readFinishVote } from "./finish-votes";
import { readUndoRevision } from "./undo-revision";
import { getShow } from "./library";

type Field = string | number | boolean | null;
function digest(fields: (Field | undefined | Field[][])[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}
function editor(tmdbId: number) {
  const show = getShow(tmdbId);
  const vote = readFinishVote(tmdbId);
  // Titles and artwork can refresh without changing the edit's scope.
  const guideRevision = digest([
    tmdbId,
    show?.addedAt,
    show?.manualStatus,
    readUndoRevision(tmdbId),
    show?.episodes.map((e) => [e.tmdbId, e.seasonNumber, e.episodeNumber, e.airDate]),
  ]);
  const editRevision = digest([
    guideRevision,
    show?.lastActivityAt,
    vote.revision,
    show?.episodes.map((e) => [e.changedAt, e.watched]),
  ]);
  return { show, vote, editRevision, guideRevision };
}

export function readEditor(tmdbId: number) {
  return getDatabase().transaction(() => editor(tmdbId));
}

interface Batch {
  guideRevision: string;
  marks: (string | null)[];
  watched: boolean;
}

function compatible(current: ReturnType<typeof editor>, batch: Batch) {
  const episodes = current.show?.episodes;
  // The guide digest fixes episode identity and order. A newer mark agreeing
  // with the batch is safe to skip and will stay outside this edit's Undo.
  return (
    current.guideRevision === batch.guideRevision &&
    episodes?.length === batch.marks.length &&
    episodes.every((e, i) => e.changedAt === batch.marks[i] || e.watched === batch.watched)
  );
}

export function editShow<T>(tmdbId: number, revision: string, write: () => T, batch?: Batch) {
  return getDatabase().transaction(
    () => {
      const current = editor(tmdbId);
      if (
        !current.show ||
        (current.editRevision !== revision && !(batch && compatible(current, batch)))
      )
        return { conflict: true } as const;
      return write();
    },
    { behavior: "immediate" },
  );
}
