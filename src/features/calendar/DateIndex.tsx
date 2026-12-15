import { isNavigationClick } from "../../ui/navigation-click";
import { addDays, dateLabel, mondayOffset, type airingsByDay, type View } from "./dates";
import "./foldout.css";

interface Props {
  start: string;
  end: string;
  day: string;
  marked: boolean;
  today: string;
  days: ReturnType<typeof airingsByDay>;
  view: View;
  select: (date: string) => void;
}

function countLabel(date: string, count: number) {
  return `${dateLabel(date, { weekday: "long", day: "numeric", month: "long" })}, ${String(count)} ${count === 1 ? "episode" : "episodes"}`;
}
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function WeekStrip({ start, today, day, days, view, select, marked }: Props) {
  return (
    <div className="calendar-strip">
      {weekdays.map((label, index) => {
        const date = addDays(start, index);
        const count = days.get(date)?.length ?? 0;
        const numeral = new Date(date).getUTCDate();
        const weekly = view === "week";
        const content = (
          <>
            <i
              aria-hidden="true"
              style={{ backgroundPosition: `${String((index * 100) / 6)}% 89%` }}
            />
            <span>{label}</span>{" "}
            {weekly && (
              <>
                {(index === 0 || numeral === 1) && (
                  <b className="calendar-month-tab">{dateLabel(date, { month: "short" })}</b>
                )}{" "}
                <strong>{numeral}</strong> <small>{count ? String(count) + " ep" : "–"}</small>
              </>
            )}
          </>
        );
        const current = weekly && today === date ? "date" : undefined;
        return weekly && count ? (
          <button
            key={label}
            type="button"
            aria-description={
              (marked && date === day ? "Next airing · " : "") + countLabel(date, count)
            }
            aria-current={current}
            data-chosen={date === day}
            onClick={() => {
              select(date);
            }}
          >
            {content}
          </button>
        ) : (
          <div key={label} aria-current={current}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function MonthGrid({ start, end, today, day, days, select, marked }: Props) {
  const cells = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const count = days.get(date)?.length ?? 0;
    const numeral = String(new Date(date).getUTCDate());
    cells.push(
      <div
        key={date}
        className="calendar-cell"
        style={date === start ? { gridColumnStart: mondayOffset(date) + 1 } : undefined}
        aria-current={date === today ? "date" : undefined}
        data-chosen={day === date}
      >
        {count ? (
          <a
            href={`#airing-${date}`}
            aria-label={countLabel(date, count)}
            aria-description={marked && date === day ? "Next airing" : undefined}
            onClick={(event) => {
              if (!isNavigationClick(event)) return;
              // A fragment navigation would split Month and its agenda into two history entries.
              event.preventDefault();
              select(date);
            }}
          >
            {numeral}
            <i aria-hidden="true" />
          </a>
        ) : (
          <span>{numeral}</span>
        )}
      </div>,
    );
  }
  return <div className="calendar-index">{cells}</div>;
}

export function DateIndex(props: Props) {
  return (
    <div className="calendar-fold" aria-label="Air dates" role="group" data-view={props.view}>
      <WeekStrip {...props} />
      {props.view === "month" && <MonthGrid {...props} />}
    </div>
  );
}
