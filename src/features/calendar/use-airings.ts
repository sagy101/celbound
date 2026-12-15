import { useEffect, useState } from "react";
import { calendarWindow, type CalendarShow } from "./dates";

interface Result {
  anchor: string;
  shows: CalendarShow[];
  updatedAt: number;
}
type Range = ReturnType<typeof calendarWindow>;

// The server includes six extra days at either end for weeks crossing the month boundary.
function covers(anchor: string, range: Range) {
  const { start, end } = calendarWindow(anchor);
  return start <= range.end && range.start <= end;
}

export function useAirings(
  day: string,
  today: string,
  initial: CalendarShow[],
  load: (day: string) => Promise<CalendarShow[]>,
  range: Range,
  updatedAt: number,
) {
  // Keep the original window for Today and a single recent window for browsing.
  const [result, setResult] = useState<Result | null>(null);
  const [failedMonth, setFailedMonth] = useState<string | null>(null);
  const anchor = day.slice(0, 7) + "-01";
  const local = covers(today, range);
  const cached = result && covers(result.anchor, range) ? result : null;
  const shows = local ? initial : (cached?.shows ?? null);
  // A route refresh only fetches the months around today. Recheck the open
  // spread separately, keeping its rows in place until the new copy arrives.
  const failed = !local && failedMonth === anchor;
  const pending = !local && !failed && cached?.updatedAt !== updatedAt;
  useEffect(() => {
    if (!pending) return;
    let active = true;
    void load(anchor).then(
      (items) => {
        if (active) {
          setResult({ anchor, shows: items, updatedAt });
          setFailedMonth(null);
        }
      },
      () => {
        if (active) setFailedMonth(anchor);
      },
    );
    return () => {
      active = false;
    };
  }, [anchor, load, pending, updatedAt]);
  return {
    shows,
    failed,
    refreshing: pending && !!shows,
    retry: () => {
      setFailedMonth(null);
    },
  };
}
