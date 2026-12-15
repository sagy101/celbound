import { readAccount, type Episode, type Show } from "./client.ts";

function csv(values: (string | number)[]) {
  return values
    .map((v) => {
      const s = String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
    })
    .join(",");
}
interface Issue {
  reason: string;
  showId: number;
  season?: number;
  episode?: number;
}
function reconcile(shows: Show[], episodes: Episode[]) {
  const issues: Issue[] = [];
  const series = new Map<number, Show>();
  const names = new Set<string>();
  for (const show of shows) {
    if (series.has(show.showid)) issues.push({ reason: "duplicate-show", showId: show.showid });
    else if (names.has(show.showname))
      issues.push({ reason: "duplicate-show-name", showId: show.showid });
    names.add(show.showname);
    series.set(show.showid, show);
  }
  const seen = new Set<string>();
  const counts = new Map<number, number>();
  const episodeLines = ["showname,season,episode,status,name,airdate"];
  for (const e of episodes) {
    const id = { showId: e.showid, season: e.season, episode: e.episode };
    const s = series.get(e.showid);
    if (!s) {
      issues.push({ ...id, reason: "unlisted-show" });
      continue;
    }
    if (!e.watched) {
      issues.push({ ...id, reason: "unexpected-unwatched" });
      continue;
    }
    const coordinate = [e.showid, e.season, e.episode].join("/");
    if (seen.has(coordinate)) {
      issues.push({ ...id, reason: "duplicate-episode" });
      continue;
    }
    seen.add(coordinate);
    if (s.ignored !== e.ignored) issues.push({ ...id, reason: "ignored-mismatch" });
    if (!e.airdate) issues.push({ ...id, reason: "undated-episode" });
    counts.set(e.showid, (counts.get(e.showid) ?? 0) + 1);
    episodeLines.push(csv([s.showname, e.season, e.episode, 1, e.name ?? "", e.airdate ?? ""]));
  }
  const totals = shows.map((s) => ({
    showId: s.showid,
    ignored: s.ignored,
    expected: s.counts.watched,
    unique: counts.get(s.showid) ?? 0,
  }));
  const complete = issues.length === 0 && totals.every((s) => s.expected === s.unique);
  const report = {
    complete,
    shows: totals,
    issues,
    episodeRows: episodes.length,
    uniqueEpisodes: seen.size,
  };
  return {
    report,
    showsCsv: complete
      ? ["showname,ignored", ...shows.map((s) => csv([s.showname, Number(s.ignored)]))].join("\n") +
        "\n"
      : null,
    episodesCsv: complete ? episodeLines.join("\n") + "\n" : null,
  };
}
export async function getSnapshot(...params: Parameters<typeof readAccount>) {
  const { shows, episodes } = await readAccount(...params);
  return reconcile(shows, episodes);
}
