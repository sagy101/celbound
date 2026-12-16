import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { useEntryText } from "../../ui/entry-memory";
import {
  cancelOnInput,
  cancelOnScrollAfterRestore,
  restoreReadingPosition,
} from "../../ui/focus-visible";
import { isNavigationClick } from "../../ui/navigation-click";

function section(link: HTMLAnchorElement) {
  return link.closest("section")?.querySelector("h2")?.id ?? "";
}

export function useCreditReturn(loadingArchive: boolean) {
  const [saved, save] = useEntryText("opened-credit", "");
  // Only remounting this history entry can restore a result. Back during a
  // pending navigation leaves the original link and its focus intact.
  const arrival = useRef(saved);
  useLayoutEffect(() => {
    if (!saved) return;
    function consume() {
      arrival.current = "";
      save("");
    }
    const stop = cancelOnInput(consume);
    window.addEventListener("popstate", consume);
    const [group, credit, top] = arrival.current.split(":");
    const waiting = group === "discover-archive" && loadingArchive;
    const stopScroll = waiting ? cancelOnScrollAfterRestore(consume) : undefined;
    const frame =
      credit && !waiting
        ? requestAnimationFrame(() => {
            if (!arrival.current) return;
            stop();
            consume();
            if (document.activeElement !== document.body || document.querySelector("dialog[open]"))
              return;
            // A source can repeat across cards. Never substitute another copy, a
            // different release or a credit removed by the refreshed edition.
            const link = document.querySelector<HTMLAnchorElement>(
              'a[data-credit="' + credit + '"]',
            );
            if (!link || section(link) !== group) return;
            restoreReadingPosition(link, Number(top));
          })
        : 0;
    return () => {
      stop();
      window.removeEventListener("popstate", consume);
      if (stopScroll) stopScroll();
      else cancelAnimationFrame(frame);
    };
  }, [loadingArchive, saved, save]);

  return (event: MouseEvent<HTMLDivElement>) => {
    if (!isNavigationClick(event) || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[data-credit]");
    if (link)
      save([section(link), link.dataset.credit, link.getBoundingClientRect().top].join(":"));
  };
}
