import { beforeEach, expect, it, vi } from "vitest";
import { matchEpisode } from "./match";
import { featuredEpisode } from "./featured";
import { readPublic } from "./http";

vi.mock("./http", () => ({ readPublic: vi.fn() }));

const origin = "https://paper-cap.example";
const service = {
  id: "db635448-e736-4257-bef6-8afb046dc5a1",
  name: "Paper cap",
  mode: "title",
  origin,
} as const;
const target = { title: "Brass Fern", season: 1, episode: 5, showId: 231, singleSeason: true };
const address = "/show/BT32";
const play = "/screen/zp-90";
const watch = play + "?ep=5&audio=sub";
const previous = play + "?ep=4&audio=sub";
const card =
  '<article><h1><img alt="Brass Fern"></h1><div><a href="' +
  watch +
  '">Play episode 5</a></div></article>';
const detail =
  '<header><h1>Brass Fern</h1><a href="' +
  play +
  '">Play</a></header><a href="https://www.themoviedb.org/tv/231">TMDB</a>';
function active(episode: number) {
  return (
    '<div><div><h1><a href="' +
    address +
    '">Brass Fern</a></h1></div><div><span>Episode ' +
    String(episode) +
    "</span></div></div>"
  );
}

const responses = new Map<string, string>();
const controller = new AbortController();
const signal = controller.signal;
function requests() {
  return vi.mocked(readPublic).mock.calls.map(([url]) => url);
}
beforeEach(() => {
  responses.clear();
  responses.set("/", card);
  responses.set(watch, active(5));
  responses.set(previous, active(4));
  responses.set(address, detail);
  vi.mocked(readPublic)
    .mockReset()
    .mockImplementation((url) => {
      const html = responses.get(url.slice(origin.length));
      return Promise.resolve(
        html ? { url, type: "text/html", bytes: new TextEncoder().encode(html) } : null,
      );
    });
});

it("confirms a featured episode using the release's public catalogue identity without fetching external links", async () => {
  expect(await featuredEpisode(service, target, signal)).toEqual({
    kind: "episode",
    links: [{ href: origin + watch, label: "S01E05" }],
  });
  expect(requests()).toEqual(["/", watch, address].map((path) => origin + path));
});

it("verifies the adjacent episode on the same release before returning its URL", async () => {
  responses.set("/", card.replace('<img alt="Brass Fern">', "Gilded Leaves"));
  const result = await featuredEpisode(
    service,
    { ...target, episode: 4, aliases: ["Gilded Leaves"] },
    signal,
  );
  expect(result?.links[0]?.href).toBe(origin + previous);
  expect(requests()).toEqual(["/", watch, address, previous].map((path) => origin + path));
});

it.each([{ singleSeason: false }, { season: 2 }, { showId: 0 }, { episode: 0 }])(
  "skips the homepage without single-season evidence for %o",
  async (change) => {
    expect(await featuredEpisode(service, { ...target, ...change }, signal)).toBeNull();
    expect(requests()).toEqual([]);
  },
);

it.each([
  card.replace("Brass Fern", "Brass Fern II"),
  card + card.replace(play, "/other"),
  card.replace("Play episode 5", "Play episode 3"),
  card.replace(play, "https://elsewhere.example/screen"),
  card.replace("audio=sub", "audio=sub&ep=2"),
  card.replace("audio=sub", "season=2"),
  card.replace("<div>", "</article><article><div>"),
  card.replace("<h1>", "<h1 hidden>"),
  card.replace("</h1>", "</h1><span>Season 2</span>"),
])("ignores ambiguous, hidden or unrelated features (%#)", async (html) => {
  responses.set("/", html);
  expect(await featuredEpisode(service, target, signal)).toBeNull();
  expect(requests()).toEqual([origin + "/"]);
});

it.each([
  [watch, active(4)],
  [watch, active(5).replace("</h1>", "</h1><strong>Season 2</strong>")],
  [watch, active(5).replace("<span>", "<span>Episode 4</span><span>")],
  [watch, active(5).replace("<span>", '<a href="/next"><span>').replace("</span>", "</span></a>")],
  [watch, active(5).replace(address, address + "?ep=2")],
  [watch, active(5).replace("Brass Fern", "Brass Fern II")],
  [watch, active(5).replace(address, "https://elsewhere.example/title")],
  [watch, active(5).replace("<span>Episode 5</span>", "<aside>Episode 5</aside>")],
  [watch, active(5).replace("Episode 5", "Episode 5.5")],
  [watch, active(5).replace("<span>", '<span aria-hidden="true">')],
  [address, detail.replace("231", "232")],
  [address, detail.replace("</h1>", "</h1><span>Season 2</span>")],
  [address, detail.replace("themoviedb.org", "elsewhere.example")],
  [address, detail.replace("Brass Fern", "Brass Fern II")],
  [address, detail.replace(play, "/other")],
  [address, detail + '<a href="https://www.themoviedb.org/tv/99">TMDB</a>'],
])("requires release and selection evidence at every step (%#)", async (path, html) => {
  responses.set(path, html);
  expect(await featuredEpisode(service, { ...target, episode: 4 }, signal)).toBeNull();
  expect(requests()).toContain(origin + path);
  expect(requests()).not.toContain(origin + address + "?ep=2");
  expect(requests().every((url) => new URL(url).origin === origin)).toBe(true);
});

it("does not continue a cancelled lookup", async () => {
  const cancelled = new AbortController();
  cancelled.abort();
  expect(await featuredEpisode(service, target, cancelled.signal)).toBeNull();
  expect(requests()).toEqual([]);
});

it("keeps a published selector verbatim when the requested episode is already selected", async () => {
  const padded = watch.replace("ep=5", "ep=05");
  responses.set("/", card.replace(watch, padded));
  responses.set(padded, active(5));
  const result = await featuredEpisode(service, target, signal);
  expect(result?.links[0]?.href).toBe(origin + padded);
  expect(requests()).toContain(result?.links[0]?.href);
});

it.each([active(5), active(4).replace(address, "/other"), undefined])(
  "keeps only the confirmed series when the adjacent episode is unverified (%#)",
  async (html) => {
    if (html) responses.set(previous, html);
    else responses.delete(previous);
    const observe = vi.fn();
    expect(await matchEpisode(service, { ...target, episode: 4 }, signal, observe)).toEqual({
      kind: "series",
      links: [{ href: origin + address, label: target.title }],
    });
    expect(requests()).toEqual(["/", watch, address, previous].map((path) => origin + path));
    expect(observe).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "featured",
        reads: 4,
        selectorTried: true,
        seriesConfirmed: true,
        episodeConfirmed: false,
        reason: html ? "unverified-episode" : "no-response",
      }),
    );
  },
);

it.each(["timeout", "cancel"])(
  "handles %s while checking the adjacent episode after verifying its series",
  async (reason) => {
    const caller = new AbortController();
    const deadline = new AbortController();
    const read = vi.mocked(readPublic).getMockImplementation();
    if (!read) throw Error("Missing fixture reader");
    vi.mocked(readPublic).mockImplementation((url, signal, kind) => {
      if (url === origin + previous) (reason === "cancel" ? caller : deadline).abort();
      // Even a valid response arriving after the deadline must be discarded.
      return read(url, signal, kind);
    });
    const observe = vi.fn();
    const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    try {
      const result = await matchEpisode(service, { ...target, episode: 4 }, caller.signal, observe);
      expect(requests()).toEqual(["/", watch, address, previous].map((path) => origin + path));
      if (reason === "cancel") {
        expect(result).toBeNull();
        expect(observe).not.toHaveBeenCalled();
      } else {
        expect(result).toEqual({
          kind: "series",
          links: [{ href: origin + address, label: target.title }],
        });
        expect(observe).toHaveBeenCalledWith(
          expect.objectContaining({
            seriesConfirmed: true,
            episodeConfirmed: false,
            reason: "timeout",
          }),
        );
      }
    } finally {
      timer.mockRestore();
    }
  },
);
