import { useHydrated } from "@tanstack/react-router";
import { canAnimate } from "../../ui/effects/motion-policy";
import { useEntryText } from "../../ui/entry-memory";
import { useRef } from "react";
import { useAiringReturn } from "./use-airing-return";
import { useAiringFocus } from "./use-airing-focus";
import { useAirings } from "./use-airings";
import { Icon } from "../../ui/primitives/icon";
import {
  airingsByDay,
  dateLabel,
  nextAiring,
  period,
  shift,
  type CalendarShow,
  type View,
} from "./dates";
import { CalendarBookmark } from "./CalendarBookmark";
import { DateIndex } from "./DateIndex";
import { useCalendarTurn } from "./use-calendar-turn";
import "./calendar.css";

function AirTime({ seconds }: { seconds: number | undefined }) {
  if (!seconds) return null;
  const iso = new Date(seconds * 1000).toISOString();
  return <time dateTime={iso}>{iso.slice(11, 16)} UTC</time>;
}
export function Calendar({
  shows: initial,
  load,
  today,
  airtimes = {},
  openNext = false,
  updatedAt = 0,
}: {
  shows: CalendarShow[];
  load: (day: string) => Promise<CalendarShow[]>;
  today: string;
  airtimes?: Record<string, number>;
  openNext?: boolean;
  updatedAt?: number;
}) {
  const [saved, setView] = useEntryText("calendar-view", "week");
  const view = saved === "month" ? "month" : "week";
  // Follow fresh air dates while the cached issue loads. Once the reader engages, keep their week.
  const next = openNext ? nextAiring(initial, today) : undefined;
  const [selected, setDay] = useEntryText("date", openNext ? "next" : "");
  const day = selected === "next" ? (next ?? today) : selected || today;
  function pinWeek() {
    if (selected === "next") setDay(day);
  }
  const marked = day === next;
  const hydrated = useHydrated();
  const range = period(day, view);
  const { start, end } = range;
  const heading = useRef<HTMLHeadingElement>(null);
  const { shows, failed, retry, refreshing } = useAirings(
    day,
    today,
    initial,
    load,
    range,
    updatedAt,
  );
  const { page, prepareFold, jumpToDate } = useCalendarTurn(
    day,
    view,
    start,
    shows ? "ready" : failed ? "failed" : "loading",
  );
  function turnTo(date: string) {
    prepareFold();
    setDay(date);
  }
  const { rememberFocus, forgetFocus, retryTarget } = useAiringFocus(page, start);
  const openEpisode = useAiringReturn(page, start, !!shows, pinWeek);
  const active = day === today;
  const stamp =
    view === "month"
      ? dateLabel(day, { month: "short" }) + " ’" + day.slice(2, 4)
      : active
        ? "Today"
        : dateLabel(day, { day: "numeric", month: "short" });
  const days = airingsByDay(shows ?? [], { start, end });
  const title =
    view === "month"
      ? dateLabel(day, { month: "long", year: "numeric" })
      : new Intl.DateTimeFormat("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
          .formatRange(new Date(start), new Date(end))
          .replace(/\s+/gu, " ");
  return (
    <div
      className="calendar-page"
      data-next={marked}
      data-arriving={marked && selected === "next" && hydrated && canAnimate()}
      ref={page}
      onFocus={(event) => {
        // Focus sent to the agenda or heading must not overwrite a just-selected date.
        if (event.target.matches("a, button")) pinWeek();
        rememberFocus(event);
      }}
      onBlur={forgetFocus}
    >
      <div className="calendar-toolbar">
        <div className="calendar-views" data-view={view} role="group" aria-label="Calendar view">
          {(["week", "month"] satisfies View[]).map((option) => (
            <button
              type="button"
              key={option}
              aria-pressed={option === view}
              onClick={() => {
                if (option === view) return;
                pinWeek();
                prepareFold();
                setView(option);
              }}
            >
              {option === "week" ? "Week" : "Month"}
              <span aria-hidden="true">{option === "week" ? "Week" : "Month"}</span>
            </button>
          ))}
        </div>
        <div className="calendar-pager">
          <button
            type="button"
            aria-label={`Previous ${view}`}
            onClick={() => {
              turnTo(shift(day, view, -1));
            }}
          >
            <Icon name="previous" />
          </button>
          <time dateTime={day} aria-current={active ? "date" : undefined}>
            {stamp}
          </time>
          <button
            type="button"
            aria-label={`Next ${view}`}
            onClick={() => {
              turnTo(shift(day, view, 1));
            }}
          >
            <Icon name="next" />
          </button>
        </div>
      </div>
      <div className="calendar-range">
        <h2 ref={heading} tabIndex={-1} className="calendar-title" aria-live="polite">
          {title}
        </h2>
        <button
          type="button"
          className="calendar-return"
          aria-label="Back to today"
          aria-hidden={active}
          tabIndex={active ? -1 : 0}
          onClick={() => {
            turnTo("");
            heading.current?.focus({ preventScroll: true });
          }}
        >
          <Icon name="calendar" />
          Today
        </button>
      </div>
      {refreshing && (
        <div className="calendar-checking" role="status">
          Checking air dates…
        </div>
      )}
      {failed ? (
        <div className={shows ? "calendar-checking calendar-stale" : "calendar-empty"} role="alert">
          {shows ? "Update failed" : "Couldn’t load air dates."}{" "}
          <button
            type="button"
            className="paper-button"
            aria-label="Retry calendar"
            onClick={() => {
              const visible = retryTarget();
              if (visible) visible.focus({ preventScroll: true });
              else heading.current?.focus();
              retry();
            }}
          >
            {shows ? <Icon name="retry" /> : "Retry calendar"}
          </button>
        </div>
      ) : (
        !shows && (
          <p className="calendar-empty calendar-loading" role="status">
            Loading air dates…
          </p>
        )
      )}
      {shows && (
        <DateIndex
          day={day}
          view={view}
          start={start}
          end={end}
          today={today}
          days={days}
          marked={marked}
          select={(date) => {
            setDay(date);
            jumpToDate(date);
          }}
        />
      )}
      {days.size > 0 && <CalendarBookmark page={page} />}
      {shows && days.size === 0 && (
        <p className="calendar-empty calendar-break" role="status" aria-busy={refreshing}>
          No episodes this {view}.
        </p>
      )}
      {[...days].map(([date, airings]) => (
        <section
          className="calendar-day"
          role="group"
          key={date}
          id={`airing-${date}`}
          tabIndex={-1}
          aria-labelledby={`agenda-${date}`}
        >
          <h3 id={`agenda-${date}`}>
            <time dateTime={date} aria-current={date === today ? "date" : undefined}>
              <span>{dateLabel(date, { weekday: "short" })}</span>{" "}
              {dateLabel(date, { day: "2-digit", month: "short" })}
            </time>
            {date === today && <small className="calendar-today">Today</small>}
            <small className="calendar-count" aria-live="polite" aria-atomic="true">
              {airings.filter(({ episode }) => episode.watched).length} of {airings.length} watched
            </small>
          </h3>
          <ul>
            {airings.map(({ show, episode }) => (
              <li key={episode.tmdbId}>
                <a
                  onClick={openEpisode}
                  data-airing={episode.tmdbId}
                  href={`/show/${String(show.tmdbId)}`}
                >
                  <span className="calendar-number">
                    {episode.seasonNumber === 0
                      ? "Special " + String(episode.episodeNumber)
                      : `S${String(episode.seasonNumber)} · E${String(episode.episodeNumber).padStart(2, "0")}`}
                  </span>
                  <span className="calendar-details">
                    <strong>{show.name}</strong>
                    <span>{episode.name}</span>
                    <AirTime seconds={airtimes[String(episode.tmdbId)]} />
                  </span>
                  <span
                    aria-hidden={!episode.watched}
                    aria-label="Watched"
                    role="img"
                    className="calendar-watched"
                  >
                    <Icon name="check" />
                  </span>
                  <Icon name="next" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
