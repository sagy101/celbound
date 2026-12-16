import { ReloadButton } from "./ui/primitives/button";
import { createRouter, useRouterState } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { Icon } from "./ui/primitives/icon";

const missingModule =
  /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed)/;
const assetError = "Chapter asset unavailable. ";

// TanStack's lazy route component reloads on these browser messages before
// the boundary runs. Add context to the original Vite error so it reaches
// the boundary instead, preserving its stack and leaving reload to the reader.
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", ({ payload }) => {
    if (payload instanceof TypeError && missingModule.test(payload.message))
      payload.message = assetError + payload.message;
  });
}

function focusRetry(button: HTMLButtonElement | null) {
  if (!button || document.activeElement !== document.body) return;
  button.focus();
  const receipt = button.closest("main")?.querySelector(".undo-toast:has(> [role=group])");
  let top: number | undefined = window.scrollY;
  let width = innerWidth;
  let measured = 0;
  function remember() {
    top = window.scrollY;
    width = innerWidth;
  }
  function checkScroll() {
    if (top === undefined) return;
    const reachable = Math.min(top, document.documentElement.scrollHeight - innerHeight);
    if (Math.abs(window.scrollY - reachable) > 2) top = undefined;
  }
  function reveal() {
    if (!button || document.activeElement !== button) return;
    // Mobile rotation can shift the offset before resize reports the new width.
    // Otherwise check even a scroll still waiting for its event.
    if (width === innerWidth) checkScroll();
    if (top === undefined) return;
    remember();
    // Let the receipt observer update the scroll margin before revealing Retry.
    if (receipt?.isConnected && receipt.getBoundingClientRect().height !== measured) return;
    button.scrollIntoView({ block: "nearest" });
    top = window.scrollY;
  }
  button.addEventListener("focus", remember);
  window.addEventListener("scroll", checkScroll);
  if (button.matches(":focus-visible")) window.addEventListener("resize", reveal);
  function stop() {
    button?.removeEventListener("focus", remember);
    window.removeEventListener("scroll", checkScroll);
    window.removeEventListener("resize", reveal);
  }
  if (!receipt) return stop;
  // Keep the largest receipt's space until recovery finishes. Otherwise
  // expiry can clamp the scroll position between pointer down and release.
  let reserved = 0;
  const observer = new ResizeObserver(() => {
    measured = receipt.getBoundingClientRect().height;
    if (button.parentElement && measured > reserved) {
      reserved = measured;
      button.parentElement.style.marginBlockEnd = String(Math.ceil(measured)) + "px";
    }
    reveal();
  });
  observer.observe(receipt);
  return () => {
    stop();
    observer.disconnect();
  };
}

// Keep recovery inside the chapter so the current shell and other routes survive
// a failed loader. Only a deliberate retry can request fresh private data.
function ChapterRecovery({ retry, reload }: { retry: () => void; reload: boolean }) {
  const pending = useRouterState({ select: (state) => state.isLoading });
  const retrying = useRouterState({
    select: (state) =>
      state.isLoading && state.location.pathname === state.resolvedLocation?.pathname,
  });
  return (
    <section className="issue-empty chapter-recovery">
      <h2>Can’t load page</h2>
      <p role="alert">
        {reload
          ? "Celbound may have updated. Reload to reopen this chapter."
          : "Check your connection and try again."}
      </p>
      {reload ? (
        <ReloadButton ref={pending ? undefined : focusRetry} disabled={pending}>
          <Icon name="retry" /> Reload app
        </ReloadButton>
      ) : (
        <button
          className="paper-button"
          type="button"
          disabled={pending}
          aria-busy={retrying}
          ref={pending ? undefined : focusRetry}
          onClick={retry}
        >
          <Icon name="retry" />
          {retrying ? "Retrying…" : "Retry chapter"}
        </button>
      )}
    </section>
  );
}

export function getRouter() {
  // A background refresh or Retry can finish after the reader has moved.
  // Restore a saved scroll position only when entering a different visit.
  let refreshing: string | undefined;
  // Register before creating the router so a full reload snapshots the latest
  // position even if no further scrolling followed the background response.
  if (typeof window !== "undefined")
    window.addEventListener(
      "pagehide",
      () => {
        if (refreshing) rememberDocument();
      },
      true,
    );
  const router = createRouter({
    routeTree,
    scrollRestoration: ({ location }) =>
      refreshing === undefined || location.state.__TSR_key !== refreshing,
    defaultErrorComponent: ({ error }) => (
      <ChapterRecovery
        retry={retry}
        reload={
          typeof window !== "undefined" &&
          navigator.onLine &&
          error instanceof Error &&
          (error.message.startsWith("Unable to preload CSS for ") ||
            error.message.startsWith(assetError) ||
            missingModule.test(error.message))
        }
      />
    ),
  });
  function rememberDocument() {
    document.dispatchEvent(new Event("scroll"));
  }
  router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
    if (typeof document === "undefined") return;
    const from = fromLocation?.state.__TSR_key;
    const to = toLocation.state.__TSR_key;
    // A refresh clears the router's list of scrolled elements. Register the
    // document again just before it snapshots this visit on departure.
    // Doing this on arrival of the response would cancel a live swipe.
    if (refreshing && from === refreshing && from !== to) rememberDocument();
    refreshing = from === to ? from : undefined;
  });
  function retry() {
    const entry = router.state.location.state.__TSR_key;
    void router.invalidate().finally(() => {
      // The successful chapter replaces the disabled Retry button. Give the
      // reader a named starting point unless they chose another destination.
      requestAnimationFrame(() => {
        if (
          router.state.location.state.__TSR_key !== entry ||
          router.state.isLoading ||
          router.state.matches.some((match) => match.status === "error") ||
          document.activeElement !== document.body
        )
          return;
        document.querySelector<HTMLElement>(".appbar h1")?.focus();
      });
    });
  }
  return router;
}
