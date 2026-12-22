import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { usePrivacyRefresh } from "./catalog";
import { readMeasurementStatus } from "./commands";
import { ShortcutReviewContext } from "./shortcut-review";
import { ResearchControls, usePrivacyRead } from "./ResearchControls";

function Measurement({ onRetry }: { onRetry: () => void }) {
  const { data, retry } = usePrivacyRead(readMeasurementStatus);
  const [retryFocused, setRetryFocused] = useState(false);
  usePrivacyRefresh(retry);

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

function Disclosure({
  research = false,
  open,
  toggle,
}: {
  research?: boolean;
  open: boolean;
  toggle: () => void;
}) {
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
        onClick={toggle}
      >
        <Icon name={research ? "book" : "discover"} />
        <span>{research ? "Recommendation research" : "Discover privacy"}</span>
        <Icon name="next" />
      </Button>
      <section id={id + "-panel"} aria-labelledby={id} hidden={!open}>
        {open && research && <ResearchControls />}
        {open && !research && (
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
              Celbound reuses a successful ranking while its inputs stay the same.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

export function RecommendationPrivacy() {
  const reviewShortcuts = useContext(ShortcutReviewContext);
  const [open, setOpen] = useState<"diagnostics" | "research" | null>(
    reviewShortcuts ? "research" : null,
  );
  return (
    <>
      <Disclosure
        open={open === "diagnostics"}
        toggle={() => {
          setOpen(open === "diagnostics" ? null : "diagnostics");
        }}
      />
      <Disclosure
        research
        open={open === "research"}
        toggle={() => {
          setOpen(open === "research" ? null : "research");
        }}
      />
    </>
  );
}
