import { RealDebridError } from "../../integrations/real-debrid/transport";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../ui/primitives/button";
import type { CinemaAccess } from "../cinema/context";

const connectionErrors = {
  server:
    "Couldn’t connect. Ask the server operator to check the Real-Debrid configuration and subscription.",
  unavailable: "This browser couldn’t complete the Real-Debrid account check. Try again later.",
  timeout: "Real-Debrid took too long to respond. Try again later.",
  "rate-limit": "Real-Debrid received too many requests. Wait before trying again.",
  rejectedSaved:
    "Couldn’t connect. Check your subscription. To replace the saved token, choose Forget this device.",
  authorization: "Couldn’t connect. Check your Real-Debrid token and subscription.",
  failed: "Couldn’t connect. Reopen Settings and try again.",
  rememberFailed: "Couldn’t connect. Try again without saving the token.",
  reconnectFailed: "Couldn’t connect. Try again or forget this device to enter a new token.",
  cancelFailed: "Couldn’t cancel. Reload this tab to end the connection.",
  forgetFailed:
    "Couldn’t forget this device. Try again or revoke the token in your Real-Debrid account.",
};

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
    "idle" | "connecting" | "canceling" | "forgetting" | keyof typeof connectionErrors
  >("idle");
  const secure = useSyncExternalStore(
    () => () => undefined,
    () => window.isSecureContext,
    () => false,
  );
  const remote = cinema.remote === true;
  const { device, forgotten } = useDevice(
    !remote && secure && cinema.connectSaved && cinema.forget ? cinema.hasSaved : undefined,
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
    if (!connecting && !remote && !reconnect && !field?.reportValidity()) return;
    const attempt = ++request.current;
    const optIn = remember.current?.checked;
    setStatus(connecting ? "canceling" : "connecting");
    onSaving(true);
    try {
      if (connecting) await cinema.disconnect();
      else if (remote) await cinema.connect("");
      else if (reconnect) await reconnect();
      else if (field) {
        const token = field.value;
        field.value = "";
        if (optIn) await cinema.connect(token, true);
        else await cinema.connect(token);
      }
      if (request.current === attempt) setStatus("idle");
    } catch (error) {
      if (request.current !== attempt) return;
      if (connecting) setStatus("cancelFailed");
      else if (
        error instanceof RealDebridError &&
        (error.code === "timeout" || error.code === "rate-limit")
      )
        setStatus(error.code);
      else if (remote) setStatus("server");
      else if (error instanceof RealDebridError) {
        if (error.code === "authorization")
          setStatus(reconnect ? "rejectedSaved" : "authorization");
        else setStatus("unavailable");
      } else setStatus(reconnect ? "reconnectFailed" : optIn ? "rememberFailed" : "failed");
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
      {remote ? (
        <p>
          Connect to the Real-Debrid account configured on this private server. Video streams
          directly from Real-Debrid to this device. Choosing Play for an episode uses Remote
          Traffic. Prepare &amp; play can start a transfer that continues after you close Celbound.
        </p>
      ) : (
        <p>
          Your token grants access to your Real-Debrid account. This browser sends it directly to
          Real-Debrid.{" "}
          {reconnect
            ? "This browser has a saved token."
            : "By default, it stays in memory for this tab only."}
        </p>
      )}
      <p>
        Only play media you have rights to. Lookups share public episode IDs with Torrentio.{" "}
        {remote
          ? "Playback can appear in the server account’s history."
          : "Transfers can use your allowance and appear in your account history."}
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
      {!remote && !reconnect && (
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
      {status !== "idle" &&
        status !== "connecting" &&
        status !== "canceling" &&
        status !== "forgetting" && (
          <p key={status} role="alert">
            {connectionErrors[status]}
          </p>
        )}
    </>
  );
}
