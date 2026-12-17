import { useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../ui/primitives/button";
import type { CinemaAccess } from "../cinema/context";

export function PlaybackSetup({
  cinema,
  onSaving,
}: {
  cinema: CinemaAccess;
  onSaving: (saving: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [status, setStatus] = useState<
    "idle" | "connecting" | "canceling" | "failed" | "cancelFailed"
  >("idle");
  const secure = useSyncExternalStore(
    () => () => undefined,
    () => window.isSecureContext,
    () => false,
  );
  const connecting = status === "connecting";
  const canceling = status === "canceling";
  async function changeConnection() {
    const field = input.current;
    if (!field || canceling || (!connecting && !field.reportValidity())) return;
    const attempt = ++request.current;
    const token = field.value;
    field.value = "";
    setStatus(connecting ? "canceling" : "connecting");
    onSaving(true);
    try {
      if (connecting) await cinema.disconnect();
      else await cinema.connect(token);
      if (request.current === attempt) setStatus("idle");
    } catch {
      if (request.current === attempt) setStatus(connecting ? "cancelFailed" : "failed");
    } finally {
      if (request.current === attempt) onSaving(false);
    }
  }
  if (!secure) return <p>Open Celbound over HTTPS or on localhost to connect Real-Debrid.</p>;
  return (
    <>
      <p>
        Use a private device. Your token grants access to your Real-Debrid account. This tab keeps
        it in memory and sends it directly to Real-Debrid.
      </p>
      <p>
        Only play media you have rights to. Lookups share public episode IDs with Torrentio.
        Transfers can use your allowance and appear in your account history.
      </p>
      <label className="playback-token">
        Real-Debrid API token
        <input
          ref={input}
          type="password"
          required
          pattern="\S+"
          autoComplete="off"
          disabled={connecting || canceling}
        />
      </label>
      <Button
        type="button"
        aria-disabled={canceling}
        onClick={() => {
          void changeConnection();
        }}
      >
        {connecting ? "Cancel connection" : canceling ? "Canceling…" : "Connect Real-Debrid"}
      </Button>
      {status === "cancelFailed" && (
        <p role="alert">Couldn’t cancel. Reload this tab to clear your token.</p>
      )}
      {status === "failed" && (
        <p role="alert">Couldn’t connect. Check your token and subscription, then try again.</p>
      )}
    </>
  );
}
