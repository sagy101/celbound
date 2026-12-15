import { useRouter, type RegisteredRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { type homeFeed, recordVisit } from "./commands";
import "./visit-notice.css";

// A successful retry or an updated feed removes the button. Leave any new
// focus target alone, including Search after Shift+Tab.
function returnToChapter(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    if (document.activeElement === button && button.matches(":focus-visible"))
      button.closest("main")?.focus({ preventScroll: true });
  };
}

type Feed = Awaited<ReturnType<typeof homeFeed>>;
// Back can remount a cached feed before its loader finishes. Share a pending
// save in this router, and trust a success only for that exact cached feed.
const pending = new WeakMap<RegisteredRouter, { day: string; request: Promise<void> }>();
const saved = new WeakSet<Feed>();

function saveVisit(router: RegisteredRouter) {
  // A delayed response can outlive the UTC day that the server recorded.
  const day = new Date().toISOString().slice(0, 10);
  const current = pending.get(router);
  if (current?.day === day) return current.request;
  const request = recordVisit().finally(() => {
    if (pending.get(router)?.request === request) pending.delete(router);
  });
  pending.set(router, { day, request });
  return request;
}

export function VisitNotice({ feed }: { feed: Feed }) {
  const router = useRouter();
  const [notice, setNotice] = useState<"failed" | "saving" | null>(null);
  const blockedPress = useRef(false);
  useEffect(() => {
    // A background refresh while the failure is visible must wait for Retry.
    if (notice === "failed" || saved.has(feed)) return;
    let active = true;
    void saveVisit(router).then(
      () => {
        saved.add(feed);
        if (active) setNotice(null);
      },
      () => {
        if (active) setNotice("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [feed, notice, router]);

  if (!notice) return null;
  const saving = notice === "saving";
  return (
    <p className="visit-notice" role={saving ? "status" : "alert"}>
      <span>{saving ? "Saving your visit…" : "Couldn’t save your visit."}</span>{" "}
      <Button
        type="button"
        ref={returnToChapter}
        aria-busy={saving}
        aria-disabled={saving}
        // A press begun while saving can end after another failure.
        onKeyDown={(event) => {
          if (saving && event.key === " ") event.preventDefault();
        }}
        onPointerDown={(event) => {
          if (event.isPrimary) blockedPress.current = saving;
        }}
        onClick={(event) => {
          if (saving || (event.detail && blockedPress.current)) return;
          setNotice("saving");
        }}
      >
        Retry
      </Button>
    </p>
  );
}
