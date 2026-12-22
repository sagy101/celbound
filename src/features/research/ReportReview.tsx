import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../ui/primitives/button";
import { configuredInbox, sendReport } from "../../integrations/send-report";
import { parseReport } from "./delivery-schema";
import { onResearchChange } from "./visit";

function download(name: string, json: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  link.download = "celbound-" + name + ".json";
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(link.href);
  }, 1000);
}

interface ReviewProps {
  name: "feedback" | "summary";
  json: string;
  verify?: (() => Promise<boolean>) | undefined;
  children: ReactNode;
  edit?: () => void;
  close: () => void;
}

type Action = "download" | "confirm" | "send";
type State = "ready" | "checking" | "sending" | "changed" | "error" | "unconfirmed" | "sent";

function useReportDelivery({ name, json, verify, close }: ReviewProps, origin: string | null) {
  const [state, setState] = useState<State>("ready");
  const [confirming, setConfirming] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const needsConsent = !!verify;
  useLayoutEffect(() => {
    const unsubscribe = needsConsent
      ? onResearchChange(() => {
          pending.current?.abort();
          setState((current) => (current === "sent" ? current : "changed"));
        })
      : undefined;
    return () => {
      pending.current?.abort();
      unsubscribe?.();
    };
  }, [needsConsent]);

  async function run(action: Action) {
    if (pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setState("checking");
    try {
      const current = !verify || (await verify());
      signal.throwIfAborted();
      if (!current) {
        setState("changed");
      } else if (action === "download") {
        download(name, json);
        close();
      } else if (!origin || parseReport(json) !== name) {
        setState("changed");
      } else if (action === "confirm") {
        setConfirming(true);
        setState("ready");
      } else {
        const id = reference ?? crypto.randomUUID();
        setReference(id);
        setState("sending");
        const delivered = await sendReport({ origin, id, json, signal });
        signal.throwIfAborted();
        setState(delivered ? "sent" : "unconfirmed");
      }
    } catch {
      if (!signal.aborted) setState("error");
    } finally {
      pending.current = null;
    }
  }
  function back() {
    setConfirming(false);
    setState("ready");
  }
  return { state, confirming, reference, run, back };
}

function Recipient({ origin, json }: { origin: string; json: string }) {
  return (
    <>
      <p>
        This report goes to the inbox owner at <strong>{new URL(origin).hostname}</strong>. Send
        only if you trust this host.
      </p>
      <p>
        The standard Celbound inbox deletes its copy after 30 days. The host may keep logs or
        backups. Clearing local research leaves delivered copies intact.
      </p>
      <p>
        The host can see your IP address, browser details and this Celbound site’s origin. Canceling
        can’t recall a delivered report.
      </p>
      <div>
        <strong>Exact data</strong>
        <pre>
          <code>{json}</code>
        </pre>
      </div>
    </>
  );
}

export function ReportReview(props: ReviewProps) {
  const origin = configuredInbox();
  // Replacing the reviewed content starts a new decision and aborts any pending operation.
  return (
    <Review key={JSON.stringify([origin, props.name, props.json])} {...props} origin={origin} />
  );
}

function DeliveryActions({
  delivery,
  name,
  available,
}: {
  delivery: ReturnType<typeof useReportDelivery>;
  name: ReviewProps["name"];
  available: boolean;
}) {
  const { state, confirming, run, back } = delivery;
  const busy = state === "checking" || state === "sending";
  if (confirming) {
    const sendLabel = state === "unconfirmed" ? "Retry send" : "Send " + name;
    const busyLabel = state === "sending" ? "Sending…" : "Checking…";
    return (
      <>
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            void run("send");
          }}
        >
          {busy ? busyLabel : sendLabel}
        </Button>
        <Button type="button" disabled={busy} onClick={back}>
          Back to review
        </Button>
      </>
    );
  }
  return (
    <>
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          void run("download");
        }}
      >
        {busy ? "Checking…" : "Download " + name}
      </Button>
      {available && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            void run("confirm");
          }}
        >
          Review private send
        </Button>
      )}
    </>
  );
}

function Review(props: ReviewProps & { origin: string | null }) {
  const { name, json, children, edit, close, origin } = props;
  const delivery = useReportDelivery(props, origin);
  const { state, confirming, reference } = delivery;
  const heading = useRef<HTMLHeadingElement>(null);
  const changed = state === "changed";
  const done = state === "sent";
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [confirming, done, changed]);
  const available =
    !!origin && parseReport(json) === name && typeof crypto.randomUUID === "function";
  return (
    <div className="report-flow">
      <h3 tabIndex={-1} ref={heading}>
        {done
          ? "Report received"
          : confirming && !changed
            ? "Confirm private send"
            : "Review " + name}
      </h3>
      {done ? (
        <p role="status">The inbox confirmed delivery.</p>
      ) : changed ? (
        <p role="alert">
          Research data or permission changed.{" "}
          {reference ? "The preview and retry are no longer available." : "Start a new preview."}
        </p>
      ) : confirming && origin ? (
        <Recipient origin={origin} json={json} />
      ) : (
        <>
          {children}
          <p>
            Keep this file private. Delete downloaded copies separately, even if you clear research.
          </p>
          <details open={name === "summary"}>
            <summary>Show exact data</summary>
            <pre>
              <code>{json}</code>
            </pre>
          </details>
        </>
      )}
      {state === "error" && (
        <p role="alert">Couldn’t verify this report. Check your connection and try again.</p>
      )}
      {reference && (
        <div>
          {!done && state !== "sending" && (
            <p role={state === "unconfirmed" ? "alert" : undefined}>Delivery is unconfirmed.</p>
          )}
          <p>
            Save this reference before editing or closing. To request deletion, share it privately
            with the inbox owner.
          </p>
          <span className="report-receipt">{reference}</span>
        </div>
      )}
      <div className="report-actions">
        {!done && !changed && (
          <DeliveryActions delivery={delivery} name={name} available={available} />
        )}
        {!done && edit && (
          <Button type="button" onClick={edit}>
            Edit
          </Button>
        )}
        <Button type="button" onClick={close}>
          {done ? "Done" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
