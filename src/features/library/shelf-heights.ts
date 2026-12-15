import { useLayoutEffect, useMemo } from "react";
import { measureSpines } from "./measure-spines";
import type { LibraryEntry } from "../show/library-views";

export interface ShelfContent {
  shows: LibraryEntry[];
  sort: string;
  filter: string;
  query: string;
  interactive: boolean;
}

// Keep just the layout we left. Heights belong to the mounted books and
// their current neighbors, since two poster titles can share a grid row.
function shelfHeights(shows: LibraryEntry[], interactive: boolean) {
  let sizes = new Map<HTMLElement, number>();
  const applied: HTMLElement[] = [];
  let frame = 0;
  let previous = "";
  let width = 0;
  let font = "";
  // Release containment before it could clip shadows or keyboard focus.
  function approach() {
    const last = applied.at(-1);
    if (last && last.getBoundingClientRect().bottom >= -innerHeight) release();
  }
  function focus(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const row = target.closest("li");
    if (!target.closest(".library-shelf") || (row && applied.includes(row))) release();
  }
  function expand(count: number) {
    for (const row of applied.splice(-count)) {
      row.style.removeProperty("contain-intrinsic-height");
      row.style.removeProperty("content-visibility");
    }
  }
  function release() {
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", approach);
    document.removeEventListener("focusin", focus, true);
    expand(applied.length);
  }
  // Chromium omits skipped titles from its accessibility tree. Once the
  // bookmark is painted, restore the nearest rows first, even without input.
  function restore() {
    expand(32);
    if (applied.length) frame = requestAnimationFrame(restore);
    else release();
  }
  function clear() {
    release();
    sizes.clear();
  }
  function prepare(book: Element | undefined, layout: string) {
    const shelf = book?.parentElement;
    if (!shelf || document.fonts.status !== "loaded" || shelf.ariaBusy === "true") {
      clear();
      return;
    }
    // The reader can press a selector before the resize observer runs.
    const nextWidth = shelf.getBoundingClientRect().width;
    const nextFont = getComputedStyle(document.documentElement).fontSize;
    if (width !== nextWidth || font !== nextFont) clear();
    width = nextWidth;
    font = nextFont;
    const rows = Array.from(shelf.children);
    const end = rows.indexOf(book) - 24;
    if (end < 72) {
      clear();
      return;
    }
    const measured = new Map<HTMLElement, number>();
    for (const row of rows.slice(0, end)) {
      if (
        row instanceof HTMLElement &&
        row.hasAttribute("data-volume") &&
        !row.hasAttribute("data-distant")
      )
        measured.set(row, row.getBoundingClientRect().height);
    }
    release();
    // Only the first deep phone turn lacks measured destination rows.
    // Wider shelves may place several Spines in one grid row.
    if (
      interactive &&
      layout === "Posters" &&
      sizes.size === 0 &&
      width >= 320 &&
      innerWidth <= 420 &&
      parseFloat(font) >= 16 &&
      parseFloat(font) <= 32
    )
      sizes = measureSpines(shelf, width, measured.keys(), shows);
    if (layout !== previous) {
      for (const row of measured.keys()) {
        const size = sizes.get(row);
        if (!size) continue;
        row.style.containIntrinsicHeight = String(size) + "px";
        row.style.contentVisibility = "auto";
        applied.push(row);
      }
    }
    if (applied.length) {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(restore);
      });
      window.addEventListener("scroll", approach);
      document.addEventListener("focusin", focus, true);
    }
    sizes = measured;
    previous = layout;
  }
  return { clear, prepare };
}

export function useShelfHeights({ shows, sort, filter, query, interactive }: ShelfContent) {
  const heights = useMemo(() => shelfHeights(shows, interactive), [shows, interactive]);
  useLayoutEffect(() => {
    document.fonts.addEventListener("loading", heights.clear);
    return () => {
      document.fonts.removeEventListener("loading", heights.clear);
      heights.clear();
    };
  }, [heights, sort, filter, query]);
  return heights;
}
