import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import type { SearchHit } from "../show/types";

export const rowId = (id: number) => "search-result-" + String(id);

export function turnInsert(leaf: Element | null, opening: boolean) {
  if (!leaf || !canAnimate()) return;
  const folded = opening
    ? "perspective(900px) rotateY(14deg)"
    : "perspective(160px) rotateY(-72deg)";
  const effect = leaf.animate([{ transform: folded }, { transform: "none" }], {
    duration: 260,
    easing: "cubic-bezier(.16,.78,.24,1)",
  });
  const cancel = () => {
    effect.cancel();
  };
  const release = observeMotion(cancel);
  effect.onfinish = effect.oncancel = release;
  return cancel;
}

// The router or a rotation can leave the focused control behind the query or navigation.
function revealControl(target: Element, top?: number) {
  if (top !== undefined)
    window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: "instant" });
  const box = target.getBoundingClientRect();
  if (!target.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)))
    target.scrollIntoView({ block: "center", behavior: "instant" });
}

export function useSearchInsert(
  input: RefObject<HTMLInputElement | null>,
  openPreview: (id: number) => void,
) {
  const origin = useRef<{ link: HTMLAnchorElement; top: number } | null>(null);
  const [picked, setPicked] = useState<SearchHit | null>(null);
  const bookmark = useRef<{ id: string; top: number } | null>(null);
  const fromPreview = useRef<SearchHit | null>(null);

  // The router restores scroll after popstate. Wait for hashchange before
  // positioning Add or revealing the result restored by a preview dismissal.
  useLayoutEffect(() => {
    function afterPreview() {
      const hit = fromPreview.current;
      fromPreview.current = null;
      // Skip to content can leave a non-preview fragment on the results entry.
      if (window.location.hash.startsWith("#anime-")) return;
      const saved = origin.current;
      origin.current = null;
      if (hit) setPicked(hit);
      else if (saved) {
        // The dialog may still own focus during hashchange. After it closes,
        // compensate for reflow only if the original result still owns focus.
        requestAnimationFrame(() => {
          if (document.activeElement !== saved.link) return;
          revealControl(saved.link, saved.top);
          const stop = turnInsert(saved.link.querySelector(".search-poster"), false);
          if (stop) saved.link.addEventListener("blur", stop, { once: true });
        });
      } else if (document.activeElement?.matches(".search-results a, .search-confirm"))
        revealControl(document.activeElement);
    }
    window.addEventListener("hashchange", afterPreview);
    return () => {
      window.removeEventListener("hashchange", afterPreview);
    };
  }, []);

  function pick(hit: SearchHit, closePreview?: () => void) {
    const id = rowId(hit.tmdbId);
    const button = document.getElementById(id)?.querySelector("button");
    bookmark.current = button ? { id, top: button.getBoundingClientRect().top } : null;
    if (!closePreview) {
      setPicked(hit);
      return;
    }
    fromPreview.current = hit;
    closePreview();
  }

  useLayoutEffect(() => {
    if (picked) return;
    const saved = bookmark.current;
    bookmark.current = null;
    if (document.activeElement?.closest("dialog")) return;
    const row = saved && document.getElementById(saved.id);
    const target = row?.querySelector("button") ?? row?.querySelector("a");
    if (!saved || !target || !row) {
      input.current?.focus();
      return;
    }
    target.focus({ preventScroll: true });
    revealControl(target, saved.top);
    return turnInsert(row.querySelector(".search-poster"), false);
  }, [input, picked]);
  return {
    picked,
    pick,
    open: (id: number, link: HTMLAnchorElement) => {
      origin.current = { link, top: link.getBoundingClientRect().top };
      openPreview(id);
    },
    back: () => {
      setPicked(null);
    },
  };
}
