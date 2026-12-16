import { isNavigationClick } from "../../ui/navigation-click";
import { useShelfPress } from "./use-shelf-press";
import { useOpeningShelf } from "./use-opening-shelf";
import { useShelfMotion } from "./shelf-motion";
import { LibraryCard } from "./LibraryCard";
import { enableSpineSwipes } from "./spine-swipe";
import { useSpineActions, type SpineActions } from "./use-spine-actions";
import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { useSearchInput } from "../../ui/use-search-input";
import { useEntryText } from "../../ui/entry-memory";
import type { LibraryEntry } from "../show/library-views";
import { statusLabels } from "../show/components/show-print";
import { Icon } from "../../ui/primitives/icon";
import { useShelfPlace } from "./use-shelf-place";
import "./library.css";
import "./spine.css";

type Filter = "all" | LibraryEntry["show"]["status"];
const filters: Filter[] = [
  "all",
  "watching",
  "caught-up",
  "plan",
  "completed",
  "paused",
  "dropped",
];
const sorts = [
  { value: "recent", label: "Recent activity" },
  { value: "name", label: "Name" },
  { value: "status", label: "Status" },
  { value: "progress", label: "Progress" },
  { value: "next-air", label: "Next air date" },
];
function sortShows(a: LibraryEntry, b: LibraryEntry, sort: string) {
  const byName = a.show.name.localeCompare(b.show.name);
  if (sort === "status")
    return filters.indexOf(a.show.status) - filters.indexOf(b.show.status) || byName;
  if (sort === "recent")
    return b.show.lastActivityAt.localeCompare(a.show.lastActivityAt) || byName;
  if (sort === "progress") return b.facts.progress - a.facts.progress || byName;
  if (sort === "next-air")
    return (
      (a.facts.nextAir ?? "9999-99-99").localeCompare(b.facts.nextAir ?? "9999-99-99") || byName
    );
  return byName;
}
// The same keyed books stay mounted. Only add dividers where there is a choice of shelves.
function bookends(entries: LibraryEntry[], books: ReactNode[]) {
  if (entries[0]?.show.status === entries.at(-1)?.show.status) return books;
  const rows: ReactNode[] = [];
  let start = 0;
  for (const [i, entry] of entries.entries()) {
    const status = entry.show.status;
    if (entries[i + 1]?.show.status === status) continue;
    rows.push(
      <li key={status} className="shelf-divider" data-status={status}>
        <h3>
          {statusLabels[status]} <span>{i + 1 - start}</span>
        </h3>
      </li>,
      ...books.slice(start, i + 1),
    );
    start = i + 1;
  }
  return rows;
}
export function Library({
  shows,
  actions,
  opening,
  refreshing,
}: {
  shows: LibraryEntry[];
  actions?: SpineActions;
  opening?: boolean;
  refreshing?: boolean;
}) {
  const { input: filterInput, value: query, setValue: setQuery } = useSearchInput();
  const [choice, setFilter] = useEntryText("status", ""),
    [initial, rememberInitial] = useEntryText("opening-status", ""),
    [sort, setSort] = useEntryText("sort", "recent"),
    [layout, setLayout] = useEntryText("display", "Posters");
  // Warm navigation can briefly serve the previous visit’s cards. Pin the
  // first confirmed shelf, then keep it through progress changes and Back.
  const filter =
    choice ||
    initial ||
    (shows.some(({ show }) => show.status === "watching") ? "watching" : "all");
  useEffect(() => {
    if (!refreshing && !initial && shows.length) rememberInitial(filter);
  }, [refreshing, initial, shows.length, filter, rememberInitial]);
  const { toolbar, grid, remember, restart, bookmark, openSeries } = useShelfPlace(layout, {
    shows,
    sort,
    filter,
    query,
    interactive: !!actions,
  });
  useShelfMotion(grid, toolbar, layout, sort, filter, query);
  const { feedback, pending, mark, outdated, refresh, revealControl, beforeTab } = useSpineActions(
    grid,
    actions,
  );
  const press = useShelfPress();
  const term = query.trim().toLocaleLowerCase();
  const visible = shows
    .filter(
      ({ show }) =>
        (filter === "all" || show.status === filter) &&
        (show.name.toLocaleLowerCase().includes(term) ||
          show.originalName.toLocaleLowerCase().includes(term)),
    )
    .sort((a, b) => sortShows(a, b, sort));
  const editable = !!actions && layout === "Spines" && visible.length > 0;
  useEffect(() => {
    if (editable && grid.current) return enableSpineSwipes(grid.current);
  }, [editable, grid]);
  const retained =
    bookmark === null ? undefined : visible.find(({ show }) => show.tmdbId === bookmark);
  // Only a turn at the very top can briefly omit distant rows without moving the reader.
  const [fromTop, setFromTop] = useState(false);
  const turning = useDeferredValue(layout) !== layout && fromTop && !!actions;
  const count = useOpeningShelf(
    (turning || (!!opening && layout === "Posters")) &&
      bookmark === null &&
      !term &&
      (!choice || choice === "all") &&
      sort === "recent",
    visible.length,
  );
  if (shows.length === 0)
    return (
      <section className="issue-section">
        <div className="issue-empty">
          <h2>Your library is empty</h2>
          <p>Search for your first show. Adding shows requires a TMDB read token.</p>
          <a className="paper-button" href="/search">
            Find a show
          </a>
        </div>
      </section>
    );
  const page = count < visible.length ? visible.slice(0, count) : visible;
  const books = page.map((entry) => (
    <LibraryCard
      key={entry.show.tmdbId}
      {...entry}
      editable={editable}
      mark={mark}
      busy={outdated || !!pending("/show/" + String(entry.show.tmdbId))}
      marked={entry === retained}
    />
  ));
  return (
    <section className="library-shelf">
      <div className="library-toolbar" ref={toolbar}>
        <div className="library-heading">
          <h2 aria-label="Your shows">
            <select
              aria-label="Show status"
              value={filter}
              onChange={(e) => {
                restart();
                setFilter(e.target.value);
              }}
            >
              {filters.map((f) => (
                <option value={f} key={f}>
                  {f === "all" ? "All anime" : statusLabels[f]}
                </option>
              ))}
            </select>
          </h2>
          <span role="status">
            {visible.length}
            {visible.length !== shows.length && (
              <span className="library-total"> / {shows.length}</span>
            )}
          </span>
          <div
            className="library-display"
            data-layout={layout}
            role="group"
            aria-label="Library layout"
          >
            {["Posters", "Spines"].map((name) => (
              <button
                type="button"
                key={name}
                aria-label={name}
                aria-pressed={layout === name}
                onClick={() => {
                  if (layout === name) return;
                  setFromTop(window.scrollY === 0);
                  remember();
                  setLayout(name);
                }}
              >
                <Icon name={name === "Posters" ? "posters" : "spines"} />
              </button>
            ))}
          </div>
        </div>
        <div className="library-controls">
          <label className="library-search">
            <Icon name="search" />
            <input
              ref={filterInput}
              type="search"
              aria-label="Filter by title"
              placeholder="Filter by title"
              value={query}
              onChange={(e) => {
                restart();
                setQuery(e.target.value);
              }}
            />
          </label>
          <label className="library-sort">
            <select
              aria-label="Sort by"
              value={sort}
              onChange={(e) => {
                restart();
                setSort(e.target.value);
              }}
            >
              {sorts.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {retained && (
          <a
            className="library-resume"
            href="#shelf-bookmark"
            onClick={(e) => {
              if (!isNavigationClick(e)) return;
              e.preventDefault();
              document.getElementById("shelf-bookmark")?.focus();
            }}
          >
            Resume at {retained.show.displayName ?? retained.show.name}
          </a>
        )}
      </div>
      {feedback}
      {outdated && (
        <p role="alert">
          Library updates unavailable.{" "}
          <button
            className="paper-button"
            onClick={() => {
              void refresh();
            }}
          >
            Refresh Library
          </button>
        </p>
      )}
      {visible.length ? (
        <ul
          {...press}
          aria-busy={count < visible.length || undefined}
          ref={grid}
          onClick={openSeries}
          className="library-grid"
          data-layout={layout}
          onKeyDown={beforeTab}
          onFocus={(event) => {
            if (event.relatedTarget || event.target.matches("button"))
              revealControl(event.target, toolbar.current, event.relatedTarget);
          }}
        >
          {sort === "status" ? bookends(visible, books) : books}
        </ul>
      ) : (
        <div className="library-no-results">
          <h3>No matching shows</h3>
          <button
            className="paper-button"
            onClick={() => {
              setFilter("all");
              setQuery("");
              filterInput.current?.focus();
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </section>
  );
}
