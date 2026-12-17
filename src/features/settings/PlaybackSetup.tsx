import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../ui/primitives/button";
import type { CinemaAccess } from "../cinema/context";

type Device = "checking" | "empty" | "saved" | "unavailable" | "forgotten";

function useDevice(hasSaved: CinemaAccess["hasSaved"]) {
  const [device, setDevice] = useState<Device>("checking");
  const lookup = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    if (!hasSaved || device !== "checking") return;
    let active = true;
    lookup.current ??= hasSaved();
    void lookup.current.then(
      (saved) => {
        if (active) setDevice(saved ? "saved" : "empty");
      },
      () => {
        if (active) setDevice("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [hasSaved, device]);
  function forgotten() {
    setDevice("forgotten");
  }
  return { device: hasSaved ? device : null, forgotten };
}

export function PlaybackSetup({
  cinema,
  onSaving,
}: {
  cinema: CinemaAccess;
  onSaving: (saving: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const remember = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [status, setStatus] = useState<
    | "idle"
    | "connecting"
    | "canceling"
    | "failed"
    | "rememberFailed"
    | "cancelFailed"
    | "forgetting"
    | "forgetFailed"
  >("idle");
  const secure = useSyncExternalStore(
    () => () => undefined,
    () => window.isSecureContext,
    () => false,
  );
  const { device, forgotten } = useDevice(
    secure && cinema.connectSaved && cinema.forget ? cinema.hasSaved : undefined,
  );
  useLayoutEffect(() => {
    if (device === "forgotten") input.current?.focus();
  }, [device]);
  const reconnect = device === "saved" && cinema.connectSaved;
  const connecting = status === "connecting";
  const canceling = status === "canceling";
  const forgetting = status === "forgetting";
  async function changeConnection() {
    if (canceling || forgetting) return;
    const field = input.current;
    if (!connecting && !reconnect && !field?.reportValidity()) return;
    const attempt = ++request.current;
    const optIn = remember.current?.checked;
    setStatus(connecting ? "canceling" : "connecting");
    onSaving(true);
    try {
      if (connecting) await cinema.disconnect();
      else if (reconnect) await reconnect();
      else if (field) {
        const token = field.value;
        field.value = "";
        if (optIn) await cinema.connect(token, true);
        else await cinema.connect(token);
      }
      if (request.current === attempt) setStatus("idle");
    } catch {
      if (request.current === attempt)
        setStatus(connecting ? "cancelFailed" : optIn ? "rememberFailed" : "failed");
    } finally {
      if (request.current === attempt) {
        if (remember.current) remember.current.checked = false;
        onSaving(false);
      }
    }
  }
  async function forget() {
    if (!cinema.forget || connecting || canceling || forgetting) return;
    setStatus("forgetting");
    onSaving(true);
    try {
      await cinema.forget();
      forgotten();
      setStatus("idle");
    } catch {
      setStatus("forgetFailed");
    } finally {
      onSaving(false);
    }
  }
  if (!secure) return <p>Open Celbound over HTTPS or on localhost to connect Real-Debrid.</p>;
  if (device === "checking") return <p role="status">Checking this device…</p>;
  return (
    <>
      <p>
        Your token grants access to your Real-Debrid account. This browser sends it directly to
        Real-Debrid.{" "}
        {reconnect
          ? "This browser has a saved token."
          : "By default, it stays in memory for this tab only."}
      </p>
      <p>
        Only play media you have rights to. Lookups share public episode IDs with Torrentio.
        Transfers can use your allowance and appear in your account history.
      </p>
      {device === "unavailable" && (
        <p role="status">
          Browser storage is unavailable. You can still connect for this tab. Any saved token may
          remain on this device.
        </p>
      )}
      {device === "forgotten" && status === "idle" && (
        <p role="status">Saved token removed from this browser.</p>
      )}
      {!reconnect && (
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
      )}
      {(device === "empty" || device === "forgotten") && (
        <>
          <label className="remember-device">
            <input
              ref={remember}
              type="checkbox"
              autoComplete="off"
              disabled={connecting || canceling}
              aria-describedby="remember-detail"
            />
            Remember this device
          </label>
          <p id="remember-detail">
            Save your token only on a trusted private device. Anyone using this browser profile can
            reconnect.
          </p>
        </>
      )}
      <Button
        type="button"
        aria-disabled={canceling || forgetting}
        onClick={() => {
          void changeConnection();
        }}
      >
        {connecting
          ? "Cancel connection"
          : canceling
            ? "Canceling…"
            : reconnect
              ? "Reconnect Real-Debrid"
              : "Connect Real-Debrid"}
      </Button>
      {reconnect && (
        <Button
          type="button"
          aria-disabled={connecting || canceling || forgetting}
          onClick={() => {
            void forget();
          }}
        >
          {forgetting ? "Forgetting…" : "Forget this device"}
        </Button>
      )}
      {status === "forgetFailed" && (
        <p role="alert">
          Couldn’t forget this device. Try again or revoke the token in your Real-Debrid account.
        </p>
      )}
      {status === "cancelFailed" && (
        <p role="alert">Couldn’t cancel. Reload this tab to end the connection.</p>
      )}
      {status === "rememberFailed" && (
        <p role="alert">
          Couldn’t connect. Check your token and subscription, or try again without saving the
          token.
        </p>
      )}
      {status === "failed" && (
        <p role="alert">
          Couldn’t connect.{" "}
          {reconnect
            ? "Try again or forget this device to enter a new token."
            : "Check your token and subscription, then try again."}
        </p>
      )}
    </>
  );
}
