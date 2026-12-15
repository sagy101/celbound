import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const meta = z.object({
  limit: z.int().positive(),
  offset: z.int().nonnegative(),
  has_more: z.boolean(),
});
const show = z.object({
  showid: z.int().positive(),
  showname: z.string().trim().min(1),
  ignored: z.boolean(),
  counts: z.object({ watched: z.int().nonnegative() }),
});
const episode = z.object({
  showid: z.int().positive(),
  season: z.int().nonnegative(),
  episode: z.int().positive(),
  name: z.string().nullable(),
  airdate: z.iso.date().nullable(),
  watched: z.boolean(),
  ignored: z.boolean(),
});
export type Show = z.infer<typeof show>;
export type Episode = z.infer<typeof episode>;
type Transport = (url: URL, options: RequestInit) => Promise<Response>;
const pageSize = 200;
const maxOffset = 10000;
const earliest = "1000-01-01";
const latest = "9999-12-31";
function api(key: string, send: Transport, pause: (ms: number) => Promise<void>) {
  let requested = false;
  async function page<T>(
    path: "shows" | "episodes",
    query: Record<string, string>,
    offset: number,
    item: z.ZodType<T>,
  ) {
    const url = new URL("https://api.myepisodes.com/v1/me/" + path);
    url.search = new URLSearchParams({
      ...query,
      limit: String(pageSize),
      offset: String(offset),
    }).toString();
    if (requested) await pause(150);
    requested = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await send(url, {
        method: "GET",
        redirect: "error",
        headers: { Authorization: "Bearer " + key, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429 && attempt < 2) {
        const seconds = Number(res.headers.get("Retry-After") ?? "1");
        if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
          throw new Error("MyEpisodes rate limit requires a later retry");
        await pause(Math.max(1000, Math.ceil(seconds * 1000)));
        continue;
      }
      if (!res.ok) throw new Error("MyEpisodes returned HTTP " + String(res.status));
      const parsed = z.object({ data: z.array(item).max(pageSize), meta }).safeParse(
        await res.json().catch(() => {
          throw new Error("Invalid JSON in MyEpisodes response");
        }),
      );
      if (!parsed.success) throw new Error("Unexpected MyEpisodes " + path + " response format");
      const result = parsed.data;
      if (result.meta.offset !== offset || (result.meta.has_more && !result.data.length))
        throw new Error("MyEpisodes returned an inconsistent page");
      return result;
    }
    throw new Error("MyEpisodes request attempts exhausted");
  }
  return {
    shows: (offset: number) =>
      page("shows", { ignored: "all", counts: "true", sort: "name", order: "asc" }, offset, show),
    episodes: (from: string, to: string, offset: number, id?: number) =>
      page(
        "episodes",
        {
          from,
          to,
          status: "watched",
          date_basis: "show",
          include_ignored: "true",
          include_pilots: "false",
          order: "asc",
          ...(id === undefined ? {} : { show: String(id) }),
        },
        offset,
        episode,
      ),
  };
}
type Reader = ReturnType<typeof api>;
async function singleDenseDay(client: Reader, day: string, series: Show[]) {
  const rows: Episode[] = [];
  for (const s of series.filter((s) => s.counts.watched > 0)) {
    let offset = 0;
    for (;;) {
      const p = await client.episodes(day, day, offset, s.showid);
      if (p.data.some((e) => e.airdate !== day || e.showid !== s.showid))
        throw new Error("MyEpisodes returned records outside the requested show or day");
      rows.push(...p.data);
      if (!p.meta.has_more) break;
      offset += p.data.length;
      if (offset > maxOffset)
        throw new Error(
          "A single show's watched episodes on one airdate exceed the provider page limit",
        );
    }
  }
  return rows;
}
async function readEpisodes(client: Reader, series: Show[]) {
  const rows: Episode[] = [];
  let from = earliest;
  let offset = 0;
  for (;;) {
    const p = await client.episodes(from, latest, offset);
    let day = from;
    let withinDay = offset;
    for (const e of p.data) {
      if (e.airdate === null) {
        if (p.meta.has_more)
          throw new Error("MyEpisodes returned an undated record inside a paginated date window");
      } else {
        if (e.airdate < day)
          throw new Error(
            "MyEpisodes changed chronological order or returned an out-of-range episode",
          );
        if (e.airdate !== day) {
          day = e.airdate;
          withinDay = 0;
        }
        withinDay++;
      }
      rows.push(e);
    }
    if (!p.meta.has_more) return rows;
    from = day;
    offset = withinDay;
    if (offset >= maxOffset) {
      // Replace this incomplete day using the API's independent per-series partitions.
      while (rows.at(-1)?.airdate === day) rows.pop();
      const partition = await singleDenseDay(client, day, series);
      for (const episode of partition) rows.push(episode);
      if (day === latest) return rows;
      from = new Date(Date.parse(day + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
      offset = 0;
    }
  }
}
export async function readAccount(
  key: string,
  send: Transport = fetch,
  pause: (ms: number) => Promise<void> = (ms) => delay(ms),
) {
  const client = api(key, send, pause);
  const shows: Show[] = [];
  for (;;) {
    const p = await client.shows(shows.length);
    shows.push(...p.data);
    if (!p.meta.has_more) break;
    if (shows.length > maxOffset)
      throw new Error("The MyEpisodes show list exceeds the provider page limit");
  }
  return { shows, episodes: await readEpisodes(client, shows) };
}
