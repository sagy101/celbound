import { useLayoutEffect, useRef, useState } from "react";
import type { PlaybackPreferences } from "../../lib/cinema";
import { Button } from "../../ui/primitives/button";
import type { CinemaAccess } from "../cinema/context";
import { PlaybackSetup } from "./PlaybackSetup";
import { PlaybackChoices } from "./PlaybackChoices";

interface EditorProps {
  cinema: CinemaAccess;
  onDirty: (dirty: boolean) => void;
  onSaving: (saving: boolean) => void;
}

function ErasePositions({
  erase,
  busy,
  onSaving,
}: {
  erase: () => Promise<void>;
  busy: boolean;
  onSaving: (saving: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<"idle" | "erased" | "failed">("idle");
  async function confirm() {
    if (busy) return;
    dialog.current?.close();
    onSaving(true);
    setResult("idle");
    try {
      await erase();
      setResult("erased");
    } catch {
      setResult("failed");
    } finally {
      onSaving(false);
    }
  }
  return (
    <>
      <Button
        type="button"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) dialog.current?.showModal();
        }}
      >
        Erase saved positions
      </Button>
      <dialog
        ref={dialog}
        className="discard-settings"
        aria-labelledby="erase-title"
        aria-describedby="erase-detail"
        onCancel={(event) => {
          event.stopPropagation();
        }}
      >
        <h3 id="erase-title">Erase saved positions?</h3>
        <p id="erase-detail">
          This removes resume points on all devices. Your watch history stays.
        </p>
        <Button type="button" onClick={() => dialog.current?.close()}>
          Keep positions
        </Button>
        <Button
          type="button"
          onClick={() => {
            void confirm();
          }}
        >
          Erase positions
        </Button>
      </dialog>
      {result === "erased" && <p role="status">Saved positions erased.</p>}
      {result === "failed" && <p role="alert">Couldn’t erase saved positions. Try again.</p>}
    </>
  );
}

function TestPlayer({ sample, busy }: { sample: CinemaAccess["sample"]; busy: boolean }) {
  if (!sample) return null;
  return (
    <Button
      type="button"
      aria-haspopup="dialog"
      aria-disabled={busy}
      onClick={(event) => {
        if (!busy) sample(event.currentTarget);
      }}
    >
      Test player
    </Button>
  );
}

function LanguageDefaults({ cinema, onDirty, onSaving }: EditorProps) {
  const [draft, setDraft] = useState<PlaybackPreferences | null>(null);
  const [status, setStatus] = useState<
    "idle" | "saving" | "saved" | "failed" | "conflict" | "disconnecting" | "disconnectFailed"
  >("idle");
  const [erasing, setErasing] = useState(false);
  const busy = erasing || status === "saving" || status === "disconnecting";
  const dirty = draft !== null;
  useLayoutEffect(() => {
    onDirty(dirty);
    return () => {
      onDirty(false);
    };
  }, [dirty, onDirty]);

  function edit(next: PlaybackPreferences) {
    const { audio, subtitles } = cinema.preferences;
    setStatus("idle");
    setDraft(next.audio === audio && next.subtitles === subtitles ? null : next);
  }
  async function save() {
    if (!draft || busy) return;
    onSaving(true);
    setStatus("saving");
    try {
      const saved = await cinema.save(draft);
      setDraft(null);
      setStatus(saved ? "saved" : "conflict");
    } catch {
      setStatus("failed");
    } finally {
      onSaving(false);
    }
  }
  async function disconnect() {
    if (busy) return;
    onSaving(true);
    setStatus("disconnecting");
    try {
      await cinema.disconnect();
    } catch {
      setStatus("disconnectFailed");
    } finally {
      onSaving(false);
    }
  }
  return (
    <>
      <PlaybackChoices value={draft ?? cinema.preferences} onChange={edit} disabled={busy} />
      <p>If a language is missing, Celbound will ask before playing.</p>
      <div className="settings-save">
        <Button
          type="button"
          aria-disabled={busy || !dirty}
          onClick={() => {
            void save();
          }}
        >
          {status === "saving" ? "Saving…" : "Save playback"}
        </Button>
        <p role="status">
          {status === "saved"
            ? "Playback saved."
            : status === "conflict"
              ? "Playback changed on another device. Review the latest choices and edit again."
              : status === "failed"
                ? "Couldn’t save playback. Your edits are still here."
                : dirty && !busy
                  ? "Unsaved playback changes"
                  : null}
        </p>
      </div>
      <TestPlayer sample={cinema.sample} busy={busy} />
      {cinema.remote ? (
        <p>
          Choosing Play for an episode uses Remote Traffic on the server’s Real-Debrid account.
          Prepare &amp; play can start a transfer that continues after you disconnect. Disconnecting
          ends access in this tab only. Your progress and the server account stay in place.
        </p>
      ) : (
        <p>
          Disconnecting Real-Debrid ends the connection in this tab only. Your progress stays.{" "}
          {cinema.forget && "To remove a saved token, disconnect and choose Forget this device. "}
          Revoke the token in your Real-Debrid account.
        </p>
      )}
      <Button
        type="button"
        aria-disabled={busy}
        onClick={() => {
          void disconnect();
        }}
      >
        {status === "disconnecting"
          ? "Disconnecting…"
          : dirty
            ? "Discard playback edits and disconnect"
            : "Disconnect"}
      </Button>
      {cinema.erase && (
        <ErasePositions
          erase={cinema.erase}
          busy={busy}
          onSaving={(saving) => {
            setErasing(saving);
            onSaving(saving);
          }}
        />
      )}
      {erasing && <p role="status">Erasing saved positions…</p>}
      {status === "disconnectFailed" && (
        <p role="alert">Couldn’t disconnect. Reload this tab to end the connection.</p>
      )}
    </>
  );
}

export function PlaybackSettings(props: EditorProps) {
  const { status } = props.cinema;
  const [busy, setBusy] = useState(false);
  const previous = useRef(status);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (previous.current !== status && document.activeElement === document.body)
      heading.current?.focus();
    previous.current = status;
  }, [status]);
  return (
    <section className="viewing-settings playback-settings" aria-labelledby="playback-heading">
      <h3 id="playback-heading" ref={heading} tabIndex={-1}>
        Playback
      </h3>
      {props.cinema.status === "setup" ? (
        <>
          <TestPlayer sample={props.cinema.sample} busy={busy} />
          <PlaybackSetup
            cinema={props.cinema}
            onSaving={(saving) => {
              setBusy(saving);
              props.onSaving(saving);
            }}
          />
        </>
      ) : (
        <LanguageDefaults {...props} />
      )}
    </section>
  );
}
