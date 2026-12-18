import type { PlaybackSample, PlaybackPreferences, PlaybackCheckpoint } from "../../lib/cinema";
import type { saveSample } from "./flow.server";
export type SavedSample = NonNullable<ReturnType<typeof saveSample>>;
interface Request {
  sample: PlaybackCheckpoint;
  tracks?: PlaybackPreferences;
}

// Serialize stop behind the final pause. Only identical idempotent requests may retry.
export function samplesFor(
  session: string,
  send: (request: Request) => Promise<SavedSample | null>,
  accepted: (saved: SavedSample) => void,
  failed: (reason: "offline" | "conflict") => void,
) {
  const controller = new AbortController();
  const closed = () => controller.signal.aborted;
  let sequence = 0;
  let tail = Promise.resolve();
  async function save(data: Request) {
    if (closed()) return;
    let saved;
    try {
      saved = await send(data).catch(() => (closed() ? null : send(data)));
    } catch {
      if (!closed()) failed("offline");
      return;
    }
    if (closed()) return;
    if (!saved) {
      controller.abort();
      failed("conflict");
      return;
    }
    accepted(saved);
  }
  return {
    stop: () => {
      controller.abort();
    },
    submit(input: PlaybackSample, tracks?: PlaybackPreferences) {
      const sample = { ...input, session, sequence: ++sequence };
      tail = tail.then(() => save({ sample, ...(tracks ? { tracks } : {}) }));
      return tail;
    },
  };
}
