import { createFileRoute } from "@tanstack/react-router";
import { Calendar } from "../features/calendar/Calendar";
import { loadAirings } from "../features/calendar/commands";
import { airtimes } from "../features/discover/commands";

const load = (day: string) => loadAirings({ data: day });
export const Route = createFileRoute("/calendar")({
  validateSearch: (search) => ({ airing: search.airing === "next" ? "next" : undefined }),
  loader: async () => {
    const today = new Date().toISOString().slice(0, 10);
    const [shows, times] = await Promise.all([load(today), airtimes()]);
    return { shows, airtimes: times, today };
  },
  component: CalendarRoute,
});
function CalendarRoute() {
  const updatedAt = Route.useMatch({ select: (match) => match.updatedAt });
  const { airing } = Route.useSearch();
  return (
    <Calendar
      key={airing}
      {...Route.useLoaderData()}
      openNext={airing === "next"}
      updatedAt={updatedAt}
      load={load}
    />
  );
}
