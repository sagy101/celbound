import { expect, it, vi } from "vitest";
import { readPublic } from "./http";
import { matchEpisode } from "./match";

vi.mock("./http", () => ({ readPublic: vi.fn() }));
const base = "https://paper.example";
const service = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "Paper",
  origin: base,
  mode: "title",
  search: base + "/search?q={query}",
} as const;
const goal = { title: "Cloud Lake", season: 1, episode: 9, name: "The last winter lantern" };
const heading = "<h1>Cloud Lake</h1>";
const pairing =
  '<div><div><a href="/title"><span>TV</span><h4>Cloud Lake</h4></a></div><div><a href="/sequel"><span>SEASON 2</span><h4>Cloud Lake Season 2</h4></a></div></div>';
const list = '<a href="/play?ep=9"><h3>09. The last winter lantern</h3></a>';
function find({
  series = "/title",
  play = "/play",
  title = heading,
  watch = "<h1>Watch Cloud Lake Episode 1</h1>",
  siblings = pairing,
  index = list,
  selected = 9,
  entry = list,
  target = goal,
} = {}) {
  const pages = new Map([
    ["/search?q=Cloud%20Lake", '<a href="' + series + '"><h2>Cloud Lake</h2></a>'],
    [series, title + '<a href="' + play + '">Watch Now</a>' + siblings],
    [play, watch + index],
    ["/play?ep=9", "<h1>Watch Cloud Lake Episode " + String(selected) + "</h1>" + entry],
  ]);
  vi.mocked(readPublic).mockImplementation((url) => {
    const body = pages.get(url.slice(base.length));
    return Promise.resolve(
      body ? { url, bytes: new TextEncoder().encode(body), type: "text/html" } : null,
    );
  });
  return matchEpisode(service, target, new AbortController().signal);
}
it("verifies a named episode on the unnumbered original next to the same title’s second season", async () => {
  expect(await find()).toMatchObject({ kind: "episode", links: [{ href: base + "/play?ep=9" }] });
});
it.each([
  { entry: list.replace("<a ", "<a hidden ") },
  { index: list.replace("<a ", "<a hidden ") },
  { watch: "<h1>Watch Another Show Episode 1</h1>" },
  { watch: "<h1>Watch Cloud Lake Episode 1</h1><h2>Season 2</h2>" },
  { play: "/play?season=2" },
  { series: "/title?season=2", siblings: pairing.replace("/title", "/title?season=2") },
  { title: "<title>Cloud Lake Season 2</title>" + heading },
  { siblings: pairing.replace("TV", "S03") },
  { siblings: pairing.replace("/sequel", "/sequel?season=1") },
  { siblings: pairing.replace("SEASON 2", "SEASON 2</span><span>SEASON 3") },
  { index: list.replace("09.", "09. Episode 5 -") },
  { entry: list + '<a aria-current="page" href="/play?ep=5">05. Other Name</a>' },
  { siblings: "" },
  { siblings: pairing.replace("/title", "/other") },
  { siblings: pairing.replace("Cloud Lake Season", "Glass Lane Season") },
  { siblings: pairing.replace("TV", "SEASON 3") },
  { siblings: pairing + "<span>Season 2</span>" },
  { target: { ...goal, season: 2 } },
  { target: { ...goal, repeatedName: true } },
  {
    target: { ...goal, name: "Episode 9" },
    index: list.replace(goal.name, "Episode 9"),
    entry: list.replace(goal.name, "Episode 9"),
  },
  { index: list.replace("09.", "08.") },
  { index: list.replace(goal.name, "A different sky") },
  { entry: list.replace(goal.name, "A different sky") },
  { entry: list.replace("ep=9", "ep=10") },
  { selected: 1 },
])("keeps uncertain originals out of direct episode results %#", async (input) => {
  expect((await find(input))?.kind).not.toBe("episode");
});
it.each([
  { series: "/title?season=2", siblings: pairing.replace("/title", "/title?season=2") },
  { title: "<title>Cloud Lake Season 2</title>" + heading },
])("leaves the search action when the parent itself contradicts the target %#", async (input) => {
  expect(await find(input)).toBeNull();
});
