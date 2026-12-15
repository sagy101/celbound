import { isNavigationClick } from "../../ui/navigation-click";
import { CloseButton } from "../../ui/primitives/button";
import { receiptShortcut } from "./receipt-shortcut";
import { focusArrival } from "./route-focus";
import { coverMotion } from "./cover-motion";
import { useLayoutEffect, useRef, useState } from "react";
import { useHydrated, useRouter, useRouterState } from "@tanstack/react-router";
import { enableSwipes } from "./swipe";
import { tabTurn } from "./tab-turn";
import { turnPage } from "./chapter-motion";
import "./navigation.css";
import { destinations } from "../../ui/destinations";
const shortcuts = new Map(destinations.map(({ key, href }) => [key.toLowerCase(), href]));
const names = new Map(destinations.map(({ href, label }) => [href, label]));
names.set("/search", "Search");

// Normalize Search chords to the printed "/" shortcut, including repeats after focus moves.
function shortcutKey(event: KeyboardEvent, heldSearch: boolean) {
  if (heldSearch) return "/";
  const letter = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) return letter === "k" ? "/" : null;
  if (
    event.target instanceof HTMLElement &&
    (event.target.isContentEditable || event.target.closest("input,textarea,select"))
  )
    return null;
  return letter;
}

export function Navigation({ notice }: { notice: string }) {
  const path = useRouterState({ select: (state) => state.resolvedLocation?.pathname });
  const [turn] = useState(tabTurn);
  useLayoutEffect(() => {
    if (path) turn.arrive(path);
  }, [path, turn]);
  const ready = useHydrated();
  const router = useRouter();
  const help = useRef<HTMLDialogElement>(null);
  const [opening, setOpening] = useState("");
  useLayoutEffect(() => {
    const receipt = receiptShortcut();
    let prefix = 0;
    let latest = 0;
    function go(path: string) {
      const request = ++latest;
      setOpening(
        names.get(new URL(path, location.origin).pathname) ??
          (path.startsWith("/preview/") ? "preview" : "show"),
      );
      void router.navigate({ href: path }).finally(() => {
        if (request === latest) setOpening("");
      });
    }
    // Search moves focus under a held key. Track the physical key even if
    // Control or Command is released before K.
    const heldSearch = new Set<string>();
    function release(event: KeyboardEvent) {
      heldSearch.delete(event.code || event.key.toLowerCase());
    }
    function cancelKeys() {
      heldSearch.clear();
    }
    function key(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.isComposing ||
        document.querySelector("dialog[open]")
      ) {
        prefix = 0;
        return;
      }
      const code = event.code || event.key.toLowerCase();
      if (!event.repeat) heldSearch.delete(code);
      const letter = shortcutKey(event, heldSearch.has(code));
      if (letter === null) {
        prefix = 0;
        return;
      }
      if (letter === "/") {
        event.preventDefault();
        prefix = 0;
        if (!event.repeat) {
          heldSearch.add(code);
          go("/search");
        }
        return;
      }
      if (letter === "?" && !event.repeat) help.current?.showModal();
      if (receipt(event, prefix > Date.now())) {
        event.preventDefault();
        prefix = 0;
        return;
      }
      const dest = shortcuts.get(letter);
      if (dest && prefix > Date.now()) go(dest);
      prefix = letter === "g" && !event.repeat ? Date.now() + 1200 : 0;
    }
    function skipToContent() {
      const main = document.getElementById("content");
      main?.focus({ preventScroll: true });
      const current = router.history.location;
      // The address may already belong to a chapter that has yet to render.
      if (router.state.isLoading || current.hash === "#content") {
        main?.scrollIntoView();
        return;
      }
      // Native fragment entries have no stable key. Share only the opaque
      // visit key so Back can recover the reader's in-memory choices.
      router.history.push(current.pathname + current.search + "#content", {
        contentVisit: current.state.__TSR_key,
      });
    }
    function click(event: MouseEvent) {
      if (!isNavigationClick(event) || !(event.target instanceof Element)) return;
      const anchor = event.target.closest("a");
      if (
        anchor?.origin !== location.origin ||
        anchor.target ||
        anchor.hasAttribute("download") ||
        !anchor.hasAttribute("href")
      )
        return;
      if (anchor.matches('.skip[href="#content"]')) {
        event.preventDefault();
        skipToContent();
        return;
      }
      if (anchor.hash) return;
      if (
        !names.has(anchor.pathname) &&
        !anchor.pathname.startsWith("/show/") &&
        !anchor.pathname.startsWith("/preview/")
      )
        return;
      event.preventDefault();
      if (anchor.matches(".mast nav a") && event.detail > 0) turn.begin(anchor);
      else turn.cancel();
      go(anchor.pathname + anchor.search);
    }
    function reset(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
      setOpening("");
    }
    const disableSwipes = enableSwipes(go);
    const cover = coverMotion();
    let departure: Element | null = null;
    let focusFrame = 0;
    const stopCover = router.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
      cancelAnimationFrame(focusFrame);
      departure = document.activeElement;
      cover.start(fromLocation?.pathname ?? "", toLocation.pathname);
    });
    const stopFocus = router.subscribe(
      "onRendered",
      ({ fromLocation, toLocation, pathChanged }) => {
        if (!fromLocation || !pathChanged || toLocation.hash) return;
        focusFrame = requestAnimationFrame(() => {
          focusArrival(toLocation.pathname, departure);
        });
      },
    );
    const stopMotion = router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
      cover.finish(toLocation.pathname);
      if (fromLocation) turnPage(fromLocation.pathname, toLocation.pathname);
    });
    window.addEventListener("pageshow", reset);
    document.addEventListener("keydown", key);
    document.addEventListener("keyup", release);
    document.addEventListener("visibilitychange", cancelKeys);
    window.addEventListener("blur", cancelKeys);
    document.addEventListener("click", click);
    return () => {
      turn.cancel();
      disableSwipes();
      stopMotion();
      stopCover();
      stopFocus();
      cancelAnimationFrame(focusFrame);
      cover.cancel();
      window.removeEventListener("pageshow", reset);
      document.removeEventListener("keydown", key);
      document.removeEventListener("keyup", release);
      document.removeEventListener("visibilitychange", cancelKeys);
      window.removeEventListener("blur", cancelKeys);
      document.removeEventListener("click", click);
    };
  }, [router, turn]);
  return (
    <>
      <button
        type="button"
        className="key-guide"
        disabled={!ready}
        onClick={() => help.current?.showModal()}
        aria-haspopup="dialog"
      >
        {ready ? <kbd>?</kbd> : null} Shortcuts{ready ? "" : "…"}
      </button>
      {!opening && notice && (
        <div className="undo-toast opening resume-bookmark" role="status">
          {notice}
        </div>
      )}
      {opening && (
        <div className="undo-toast opening" role="status">
          Opening {opening}…
        </div>
      )}
      <dialog className="keys" ref={help} aria-label="Keyboard shortcuts">
        <header>
          <h2>Keyboard shortcuts</h2>
          <CloseButton onClick={() => help.current?.close()} />
        </header>
        <p>
          <kbd>/</kbd>
          <span>Search</span>
        </p>
        <p>
          <kbd>Ctrl / ⌘ K</kbd>
          <span>Search</span>
        </p>
        {[...shortcuts].map(([letter, path]) => (
          <p key={letter}>
            <kbd>G {letter.toUpperCase()}</kbd>
            <span>{names.get(path)}</span>
          </p>
        ))}
        <p>
          <kbd>G Z</kbd>
          <span>Focus Undo · repeat to cycle</span>
        </p>
      </dialog>
    </>
  );
}
