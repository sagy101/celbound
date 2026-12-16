import { afterEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { researchEvent } from "../research/events";
import { changeResearch, interval, researchStatus } from "../research/store.server";
import { searchChoice } from "./choice";
import { recordSearchChoice, searchGrants } from "./choice.server";

setupSuiteDatabase("research-search-");
afterEach(() => {
  vi.useRealTimers();
  getDatabase().delete(kv).run();
});
const rows = [{ tmdbId: 42, name: "Private Title", inLibrary: false }];
function start(interactions: boolean) {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions,
    days: 90,
  });
}
function issue() {
  const grant = searchGrants(rows, "catalog", interval("interactions"))[0]?.searchGrant;
  if (!grant) throw Error("No grant");
  return searchChoice.parse({
    grant,
    tmdbId: 42,
    rank: 3,
    surface: "catalog",
    selection: "preview",
  });
}

it("requires interaction consent at both lookup and selection", () => {
  const pending = interval("interactions");
  expect(searchGrants(rows, "catalog", pending)).toEqual(rows);
  const first = start(false);
  expect(searchGrants(rows, "library", interval("interactions"))).toEqual(rows);
  changeResearch({ action: "stop", revision: first.revision });
  const second = start(true);
  expect(searchGrants(rows, "catalog", pending)).toEqual(rows);
  const stale = issue();
  const previous = interval("interactions");
  changeResearch({ action: "stop", revision: second.revision });
  recordSearchChoice(stale);
  start(true);
  expect(searchGrants(rows, "catalog", previous)).toEqual(rows);
  recordSearchChoice(stale);
  expect(researchStatus().count).toBe(0);
});

it("binds the selected result and action to a short-lived grant without retaining title or query", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  start(true);
  const pick = issue();
  expect(searchChoice.safeParse({ ...pick, query: "unwanted" }).success).toBe(false);
  expect(searchChoice.safeParse({ ...pick, rank: 0 }).success).toBe(false);
  recordSearchChoice({ ...pick, tmdbId: 43 });
  recordSearchChoice({ ...pick, surface: "library" });
  recordSearchChoice({ ...pick, selection: "guide" });
  expect(researchStatus().count).toBe(0);
  recordSearchChoice(pick);
  const raw = getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*'",
    )
    .get();
  if (!raw) throw Error("Missing selection");
  expect(researchEvent.parse(JSON.parse(raw.value))).toMatchObject({
    scope: "interactions",
    payload: { kind: "search", tmdbId: 42, surface: "catalog", rank: 3, selection: "preview" },
  });
  expect(raw.value).not.toContain(pick.grant);
  expect(raw.value).not.toContain(rows[0]?.name);
  vi.setSystemTime(Date.now() + 31 * 60_000);
  recordSearchChoice(pick);
  expect(researchStatus().count).toBe(1);
});

it("distinguishes local and remote guide links from the Add picker", () => {
  start(true);
  const expected = interval("interactions");
  const [local] = searchGrants([{ tmdbId: 7 }], "library", expected);
  const [alias] = searchGrants([{ tmdbId: 8, inLibrary: true }], "catalog", expected);
  if (!local?.searchGrant || !alias?.searchGrant) throw Error("Missing guide grants");
  recordSearchChoice({
    tmdbId: 7,
    surface: "library",
    selection: "guide",
    rank: 2,
    grant: local.searchGrant,
  });
  recordSearchChoice({
    tmdbId: 8,
    surface: "catalog",
    selection: "guide",
    rank: 5,
    grant: alias.searchGrant,
  });
  recordSearchChoice({ ...issue(), selection: "quick-add" });
  expect(researchStatus().count).toBe(3);
});
