import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { useSettingsRead } from "./catalog";
import { readMeasurementStatus } from "./commands";

function Measurement({ onRetry }: { onRetry: () => void }) {
  const { data, retry } = useSettingsRead(readMeasurementStatus);
  const [retryFocused, setRetryFocused] = useState(false);
  useEffect(() => {
    function check() {
      if (document.visibilityState === "visible" && navigator.onLine) retry();
    }
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [retry]);

  return (
    <>
      {data === false ? (
        <p role="alert">Couldn’t check measurement.</p>
      ) : (
        <div role="status">
          {data === null ? (
            <p>Checking measurement…</p>
          ) : (
            <dl>
              <dt>Seasonal picks</dt>
              <dd>{data.seasonal ? "On" : "Off"}</dd>
              <dt>From the archives</dt>
              <dd>{data.archive ? "On" : "Off"}</dd>
            </dl>
          )}
        </div>
      )}
      {/* Automatic recovery must not remove a focused button. */}
      {(data === false || retryFocused) && (
        <Button
          type="button"
          aria-disabled={data === null}
          onFocus={() => {
            setRetryFocused(true);
          }}
          onBlur={() => {
            setRetryFocused(false);
          }}
          onClick={() => {
            if (data === null) return;
            onRetry();
            retry();
          }}
        >
          {data === false ? "Retry privacy status" : "Refresh privacy status"}
        </Button>
      )}
    </>
  );
}

export function RecommendationPrivacy() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (open) trigger.current?.scrollIntoView({ block: "start" });
  }, [open]);
  return (
    <div className="discover-privacy">
      <Button
        type="button"
        id={id}
        ref={trigger}
        aria-expanded={open}
        aria-controls={id + "-panel"}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <Icon name="discover" />
        <span>Discover privacy</span>
        <Icon name="next" />
      </Button>
      <section id={id + "-panel"} aria-labelledby={id} hidden={!open}>
        {open && (
          <>
            <p>
              <strong>Measurement</strong> tracks views and follow-up actions like adding a show.
            </p>
            <Measurement
              onRetry={() => {
                trigger.current?.focus();
              }}
            />
            <p>Your votes and “Not interested” shape future picks even when measurement is off.</p>
            <p>
              When enabled, Claude can rank seasonal picks at most once an hour across your devices.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
