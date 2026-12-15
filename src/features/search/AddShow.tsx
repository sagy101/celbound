import { ShelfMark } from "../../ui/primitives/shelf-mark";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../ui/primitives/icon";
import { turnInsert } from "./search-insert";
import type { SearchHit, WatchRange } from "../show/types";

interface Season {
  seasonNumber: number;
  episodeCount: number;
}
export interface AddActions {
  add: (tmdbId: number, range: WatchRange) => Promise<void> | Promise<"opened" | "stayed">;
  preview: (tmdbId: number) => Promise<Season[]>;
}
interface SeasonResponse {
  attempt: number;
  seasons: Season[] | null;
}
function EpisodePicker({
  seasons,
  selected,
  onSelect,
}: {
  seasons: Season[];
  selected: Season;
  onSelect: (n: number) => void;
}) {
  return (
    <div className="search-positions">
      <label>
        Season
        <select
          aria-label="Season"
          name="season"
          value={selected.seasonNumber}
          onChange={(event) => {
            onSelect(Number(event.target.value));
          }}
        >
          {seasons.map((season) => (
            <option key={season.seasonNumber} value={season.seasonNumber}>
              {season.seasonNumber}
            </option>
          ))}
        </select>
      </label>
      <label>
        Episode
        <select aria-label="Episode" name="episode" key={selected.seasonNumber}>
          {Array.from({ length: selected.episodeCount }, (_, index) => (
            <option value={index + 1} key={index}>
              {index + 1}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
const saveError = "Couldn’t add this show. Try adding it again.";
const choices: { kind: WatchRange["kind"]; label: string }[] = [
  { kind: "nothing", label: "Nothing watched" },
  { kind: "episode", label: "Through an episode" },
  { kind: "aired", label: "Everything aired" },
];
export function AddShow({
  hit,
  title,
  preview,
  add,
  back,
}: { hit: SearchHit; title: string; back: () => void } & AddActions) {
  const [kind, setKind] = useState<WatchRange["kind"]>("nothing");
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<SeasonResponse | null>(null);
  const [selectedNumber, setSelected] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [reset, setReset] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const through = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error && document.activeElement === document.body) confirm.current?.focus();
  }, [error]);
  const leaf = useRef<HTMLSpanElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    leaf.current?.scrollIntoView({ block: "start", behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
    return turnInsert(leaf.current, true);
  }, []);
  useEffect(() => {
    if (kind !== "episode" || response?.attempt === attempt) return;
    let active = true;
    void preview(hit.tmdbId).then(
      (seasons) => {
        if (active)
          setResponse({
            attempt,
            seasons: seasons.filter((s) => s.seasonNumber > 0 && s.episodeCount > 0),
          });
      },
      () => {
        if (active) setResponse({ attempt, seasons: null });
      },
    );
    return () => {
      active = false;
    };
  }, [preview, hit.tmdbId, kind, attempt, response]);
  const seasons = response?.attempt === attempt ? response.seasons : undefined;
  const selected = seasons?.find((s) => s.seasonNumber === selectedNumber) ?? seasons?.[0];
  useLayoutEffect(() => {
    const source = through.current;
    const button = confirm.current;
    if (!selected || kind !== "episode" || !button || !source || source !== document.activeElement)
      return;
    // Reveal the new action only when the selected radio can stay on screen too.
    const top = source.getBoundingClientRect().top;
    const bottom =
      button.getBoundingClientRect().bottom +
      parseFloat(getComputedStyle(button).scrollMarginBottom);
    if (top < 0 || top > window.innerHeight) return;
    if (bottom - top <= window.innerHeight)
      button.scrollIntoView({ block: "nearest", behavior: "instant" });
    else source.closest("label")?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [kind, selected]);
  async function submit(form: HTMLFormElement) {
    const range =
      kind === "episode"
        ? {
            kind,
            seasonNumber: Number(new FormData(form).get("season")),
            episodeNumber: Number(new FormData(form).get("episode")),
          }
        : { kind };
    setSaving(true);
    setError(false);
    try {
      await add(hit.tmdbId, range);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      className="search-add"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          saving ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.target instanceof HTMLSelectElement
        )
          return;
        event.preventDefault();
        back();
      }}
    >
      <span ref={leaf} className="search-leaf" aria-hidden="true" />
      <button type="button" className="search-back" disabled={saving} onClick={back}>
        <Icon name="previous" /> Back to results
      </button>
      <h2 ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <form
        onFocusCapture={(event) => {
          if (event.target.matches(":focus-visible"))
            event.target.scrollIntoView({ block: "nearest", behavior: "instant" });
        }}
        onChangeCapture={(event) => {
          setError(false);
          // Read the old episode before a new season replaces its picker.
          setReset(
            event.target instanceof HTMLSelectElement &&
              event.target.name === "season" &&
              Number(new FormData(event.currentTarget).get("episode")) > 1,
          );
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}
      >
        <fieldset disabled={saving}>
          <legend>Watched up to</legend>
          {choices.map((choice) => (
            <label className="search-choice" key={choice.kind}>
              <input
                ref={choice.kind === "episode" ? through : null}
                type="radio"
                name="range"
                checked={kind === choice.kind}
                onChange={() => {
                  setKind(choice.kind);
                }}
              />
              {choice.label}
            </label>
          ))}
          {kind === "episode" && (
            <div className="search-season">
              {seasons === undefined && (
                <p className="search-pending" role="status">
                  Loading seasons…
                </p>
              )}
              {seasons === null && (
                <div role="alert">
                  TMDB seasons are unavailable.{" "}
                  <button
                    type="button"
                    onClick={() => {
                      through.current?.focus();
                      setAttempt(attempt + 1);
                    }}
                  >
                    Retry seasons
                  </button>
                </div>
              )}
              {seasons?.length === 0 && <p role="status">No numbered episodes available.</p>}
              {selected && seasons && (
                <EpisodePicker selected={selected} seasons={seasons} onSelect={setSelected} />
              )}
            </div>
          )}
        </fieldset>
        <div className="search-outcome" data-reserve={saveError}>
          {error ? (
            <p role="alert">{saveError}</p>
          ) : saving ? (
            <p role="status">Adding to library…</p>
          ) : (
            <p aria-live="polite">{reset && <span>Episode reset to 1</span>}</p>
          )}
        </div>
        <button
          ref={confirm}
          className="search-confirm"
          type="submit"
          disabled={saving || (kind === "episode" && !selected)}
        >
          {saving && <ShelfMark waiting />}
          {saving ? "Adding…" : "Add to library"}
        </button>
      </form>
    </section>
  );
}
