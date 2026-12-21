import { expect, it } from "vitest";
import { learnSearch, siteOrigin } from "./shortcut-input";
import { queryURL, searchLink } from "./shortcut-url";
import { shortcutsSchema } from "./shortcut";
const origin = "https://reel.example";
const service = {
  origin,
  id: "372a2969-e98a-4984-9dc4-64b43fcfa550",
  name: "Reel",
  mode: "episode",
} as const;
const target = { title: "Wind & Rain #2", season: 3, episode: 7 };
it("only saves a public HTTPS origin and never a pasted credential", () => {
  expect(siteOrigin(" REEL.example/ ")).toBe(origin);
  for (const input of [
    "http://reel.example",
    "https://me@reel.example",
    "https://reel.example?token=abcd",
    "https://reel.example/path",
    "127.0.0.1",
    "[::1]",
    "http://localhost",
    "local.internal",
    "reel.example:4433",
  ])
    expect(siteOrigin(input)).toBeNull();
});
it("learns a single same-origin marker and drops other details", () => {
  const template = origin + "/find?q={query}";
  expect(learnSearch(origin, origin + "/find?q=CelboundTest&track=x#secret")).toBe(template);
  expect(learnSearch(origin, template)).toBe(template);
  for (const sample of [
    "/find?token=CelboundTest",
    "/find?q=CelboundTest&q=abcd",
    "/find?q=CelboundTest&s=CelboundTest",
    "/find?q=CelboundTestmore",
    "/find?q=other",
  ])
    expect(learnSearch(origin, origin + sample)).toBeNull();
  expect(learnSearch(origin, "https://another.example/find?q=CelboundTest")).toBeNull();
  expect(new URL(queryURL(template, target.title)).searchParams.get("q")).toBe(target.title);
  expect(new URL(searchLink({ ...service, search: template }, target)).searchParams.get("q")).toBe(
    "Wind & Rain #2 S03E07",
  );
  expect(new URL(searchLink(service, target)).searchParams.get("q")).toContain(
    'site:reel.example "Wind & Rain #2" "season 3" "episode 7"',
  );
});
it("validates the stored template, image, IDs and uniqueness on read and save", () => {
  expect(shortcutsSchema.safeParse([service]).success).toBe(true);
  for (const bad of [
    { origin: "http://reel.example" },
    { id: "bad" },
    { name: " " },
    { icon: "data:image/png;base64,abc=" },
    { search: origin + "/find?q={query}&secret=x" },
    { search: "https://else.example/find?q={query}" },
  ])
    expect(shortcutsSchema.safeParse([{ ...service, ...bad }]).success).toBe(false);
  expect(shortcutsSchema.safeParse([service, service]).success).toBe(false);
});

it("refuses to preserve private paths from a sample", () => {
  for (const path of [
    "account/private-id/find",
    "session/opaque-token/search",
    "search/1264325",
    "find/31477c8d05e0460ebaa89d528e545117",
    "api/user/profile/search",
    "find/AbcbKfv92832-tL_z",
  ])
    expect(learnSearch(origin, origin + "/" + path + "?q=CelboundTest")).toBeNull();
});
it("keeps the text search route separate from the subtitle index", () => {
  const sample = origin + "/search/text/?search_txt=CelboundTest";
  const template = learnSearch(origin, sample);
  expect(template).toBe(origin + "/search/text/?search_txt={query}");
  if (!template) throw Error("Missing search template");
  expect(new URL(queryURL(template, "夜明け")).searchParams.get("search_txt")).toBe("夜明け");
});
