import { episodeCode } from "../show/components/show-print";
import type { LibraryEntry } from "../show/library-views";

// A poster stretches to its neighbour. Measure its words at the destination
// width instead, with separate columns for books with and without commands.
function spine(grid: HTMLElement, editable: boolean) {
  const row = document.createElement("li");
  if (editable) row.dataset.spine = "";
  const link = document.createElement("a");
  const art = document.createElement("div");
  art.className = "show-print-poster";
  const caption = document.createElement("div");
  caption.className = "library-caption";
  link.append(art, caption);
  row.append(link);
  grid.append(row);
  return { row, link, caption };
}

const height = (el: Element) => el.getBoundingClientRect().height;

function column(grid: HTMLElement, editable: boolean) {
  const { caption, link } = spine(grid, editable);
  const parts = new Map<string, { element: Element; size: number }>();
  function shared(el: Element) {
    const key = el.textContent;
    let copy = parts.get(key);
    if (!copy) {
      const element = el.cloneNode(true);
      if (!(element instanceof Element)) throw Error("Invalid Library caption");
      caption.append(element);
      copy = { element, size: 0 };
      parts.set(key, copy);
    }
    return copy;
  }
  function add(row: HTMLElement) {
    const title = row.querySelector("h3");
    const state = row.querySelector(".library-state");
    const progress = row.querySelector(".library-progress");
    if (!title || !state || !progress) throw Error("Missing Library caption");
    const heading = document.createElement("h3");
    heading.textContent = title.textContent;
    caption.append(heading);
    return { heading, state: shared(state), progress: shared(progress) };
  }
  function measure() {
    const style = getComputedStyle(caption);
    const inset =
      parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 2 * parseFloat(style.rowGap);
    for (const part of parts.values()) part.size = height(part.element);
    return ({ heading, state, progress }: ReturnType<typeof add>) =>
      inset + height(heading) + state.size + progress.size;
  }
  return { add, measure, link };
}

// Side tabs set a minimum. Stacked controls add a footer that may wrap
// differently for Unwatch and longer episode codes at larger text spacing.
function commands(grid: HTMLElement, watch: string, unwatch: string) {
  const { row, link } = spine(grid, !!watch || !!unwatch);
  function append(label: string, value: string) {
    const button = document.createElement("button");
    const verb = document.createElement("span");
    verb.append(document.createElementNS("http://www.w3.org/2000/svg", "svg"), label);
    const code = document.createElement("b");
    code.textContent = value;
    button.append(verb, code);
    row.append(button);
  }
  if (watch) append("Watch", watch);
  if (unwatch) append("Unwatch", unwatch);
  return { row, link, minimum: 0, extra: 0 };
}

export function measureSpines(
  shelf: HTMLElement,
  width: number,
  rows: Iterable<HTMLElement>,
  shows: LibraryEntry[],
) {
  const grid = document.createElement("ul");
  grid.className = "library-grid";
  grid.dataset.layout = "Spines";
  grid.inert = true;
  grid.setAttribute("aria-hidden", "true");
  grid.style.cssText =
    "position:fixed;inset:0 auto auto 0;height:1px;overflow:clip;contain:strict;visibility:hidden";
  grid.style.width = String(width) + "px";
  const plain = column(grid, false);
  const active = column(grid, true);
  const targets = new Map(shows.map(({ show, spine }) => [show.tmdbId, spine]));
  const controls = new Map<string, ReturnType<typeof commands>>();
  shelf.after(grid);
  try {
    // In the side layout the link gives up width to fixed two-line tabs.
    // Let the container query resolve on the two empty columns, then batch
    // all the real captions and command samples into one measurement pass.
    const sideTabs = active.link.offsetWidth < plain.link.offsetWidth;
    const items = Array.from(rows, (row) => {
      const actions = targets.get(Number(row.dataset.volume));
      const watch = actions?.watch ? episodeCode(actions.watch.season, actions.watch.episode) : "";
      const unwatch = actions?.unwatch
        ? episodeCode(actions.unwatch.season, actions.unwatch.episode)
        : "";
      const key = sideTabs ? (watch && "W") + (unwatch && "U") : watch + "/" + unwatch;
      let tabs = controls.get(key);
      if (!tabs) {
        tabs = commands(grid, watch, unwatch);
        controls.set(key, tabs);
      }
      const content = watch || unwatch ? active : plain;
      return { row, tabs, content, words: content.add(row) };
    });
    const withTabs = active.measure();
    const withoutTabs = plain.measure();
    for (const tabs of controls.values()) {
      tabs.minimum = height(tabs.link);
      tabs.extra = height(tabs.row) - tabs.minimum;
    }
    return new Map(
      items.map(({ row, tabs, content, words }) => {
        const caption = content === active ? withTabs(words) : withoutTabs(words);
        return [row, Math.max(tabs.minimum, caption) + tabs.extra];
      }),
    );
  } finally {
    grid.remove();
  }
}
