import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../ui/primitives/button";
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

export function ReportReview({ name, json, verify, children, edit, close }: ReviewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState<"ready" | "checking" | "changed" | "error">("ready");
  const invalid = useRef(false);
  const needsConsent = !!verify;
  useLayoutEffect(() => {
    heading.current?.focus();
    invalid.current = false;
    const unsubscribe = needsConsent
      ? onResearchChange(() => {
          invalid.current = true;
          setStatus("changed");
        })
      : undefined;
    return () => {
      invalid.current = true;
      unsubscribe?.();
    };
  }, [needsConsent]);

  async function save() {
    setStatus("checking");
    try {
      const current = !verify || (await verify());
      if (invalid.current) return;
      if (!current) {
        setStatus("changed");
        return;
      }
      download(name, json);
      close();
    } catch {
      if (!invalid.current) setStatus("error");
    }
  }
  return (
    <div className="report-flow">
      <h3 tabIndex={-1} ref={heading}>
        Review {name}
      </h3>
      {status === "changed" ? (
        <p role="alert">Research data or permission changed. Start a new preview.</p>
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
          {status === "error" && (
            <p role="alert">Couldn’t confirm the download. Check your connection and try again.</p>
          )}
        </>
      )}
      <div className="report-actions">
        {status !== "changed" && (
          <Button
            type="button"
            disabled={status === "checking"}
            onClick={() => {
              void save();
            }}
          >
            {status === "checking" ? "Checking…" : "Download " + name}
          </Button>
        )}
        {edit && (
          <Button type="button" onClick={edit}>
            Edit
          </Button>
        )}
        <Button type="button" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
