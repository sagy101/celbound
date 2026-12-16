import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import { useEntryText } from "../../ui/entry-memory";
import { cancelOnInput, exposed } from "../../ui/focus-visible";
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
  ready: boolean,
) {
  const origin = useRef<{ link: HTMLAnchorElement; top: number } | null>(null);
  const [picked, setPicked] = useState<SearchHit | null>(null);
  const bookmark = useRef<{ id: string; top: number; linkTop: number } | null>(null);
  const [savedResult, saveResult] = useEntryText("opened-result", "");
  const arrival = useRef(savedResult);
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
    const row = document.getElementById(id);
    const button = row?.querySelector("button");
    const link = row?.querySelector("a");
    bookmark.current =
      button && link
        ? { id, top: button.getBoundingClientRect().top, linkTop: link.getBoundingClientRect().top }
        : null;
    if (!closePreview) {
      setPicked(hit);
      return;
    }
    fromPreview.current = hit;
    closePreview();
  }

  const consume = useEffectEvent(() => {
    arrival.current = "";
    if (savedResult) saveResult("");
  });
  useLayoutEffect(() => {
    if (picked || arrival.current) return;
    consume();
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

  // Back can interrupt Show before Search unmounts. Keep native focus and
  // discard the outgoing bookmark so it cannot affect a later return.
  useLayoutEffect(() => {
    if (!savedResult || arrival.current) return;
    const discard = () => {
      consume();
    };
    const stop = cancelOnInput(discard);
    window.addEventListener("popstate", discard);
    return () => {
      stop();
      window.removeEventListener("popstate", discard);
    };
  }, [savedResult]);

  // A saved series can move to the local list immediately or reappear only
  // after its catalogue alias arrives. Never focus another result at its slot.
  useLayoutEffect(() => {
    if (!arrival.current) return;
    const [id = "", top] = arrival.current.split(":");
    const target = document
      .getElementById(id)
      ?.querySelector<HTMLAnchorElement>('a[href^="/show/"]');
    const stop = cancelOnInput(() => {
      consume();
    });
    if (!target && !ready) {
      // The router resets the guide offset after layout. Respect input
      // immediately, but measure scroll from the first frame of Search.
      let start: number;
      function moved() {
        if (window.scrollY !== start) consume();
      }
      const frame = requestAnimationFrame(() => {
        start = window.scrollY;
        document.addEventListener("scroll", moved);
      });
      return () => {
        cancelAnimationFrame(frame);
        document.removeEventListener("scroll", moved);
        stop();
      };
    }
    const frame = requestAnimationFrame(() => {
      if (!arrival.current) return;
      stop();
      consume();
      if (document.activeElement !== document.body || document.querySelector("dialog[open]"))
        return;
      if (!target) {
        input.current?.focus();
        return;
      }
      target.focus({ preventScroll: true });
      window.scrollBy({
        top: target.getBoundingClientRect().top - Number(top),
        behavior: "instant",
      });
      if (!exposed(target)) target.scrollIntoView({ block: "center", behavior: "instant" });
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [input, ready]);
  return {
    picked,
    pick,
    open: (hit: SearchHit, link: HTMLAnchorElement) => {
      const top = link.getBoundingClientRect().top;
      if (hit.inLibrary) {
        saveResult(rowId(hit.tmdbId) + ":" + String(top));
        return;
      }
      origin.current = { link, top };
      openPreview(hit.tmdbId);
    },
    added: () => {
      const place = bookmark.current;
      if (place) saveResult(place.id + ":" + String(place.linkTop));
      setPicked(null);
    },
    back: () => {
      setPicked(null);
    },
  };
}
