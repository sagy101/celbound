import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { changeResearch, interval, researchStatus } from "../research/store.server";
import {
  interactionGrant,
  issueInteractionGrants,
  recordInteraction,
} from "../research/grant.server";
import { streamingEvent, type StreamingEvent } from "../research/streaming-event";

setupSuiteDatabase("directory-grant-");
const purpose = "streaming/7";
const open = (): StreamingEvent => ({
  kind: "streaming",
  tmdbId: 7,
  observation: { action: "open" },
});
const start = (interactions: boolean) =>
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    archive: false,
    interactions,
  });
const stop = () => changeResearch({ action: "stop", revision: researchStatus().revision });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  getDatabase().delete(kv).run();
  vi.useRealTimers();
});

it("withholds grants outside optional interaction consent and rejects grants after re-enrollment", () => {
  expect(interactionGrant(purpose)).toBeNull();
  start(false);
  expect(interactionGrant(purpose)).toBeNull();
  stop();
  start(true);
  const current = interval("interactions");
  const grant = interactionGrant(purpose)?.proof;
  if (!grant || !current) throw Error("Missing grant");
  expect(grant).not.toContain(current);
  const make = vi.fn(open);
  recordInteraction(grant, "streaming/8", make);
  recordInteraction(grant, "search/7", make);
  recordInteraction(grant.slice(1), purpose, make);
  expect(make).not.toHaveBeenCalled();
  recordInteraction(grant, purpose, make);
  expect(researchStatus().count).toBe(1);
  stop();
  start(true);
  expect(issueInteractionGrants(current)).toBeNull();
  recordInteraction(grant, purpose, make);
  expect(make).toHaveBeenCalledOnce();
});

it("rejects expired grants and observations carrying extra identifying fields", () => {
  start(true);
  const grant = interactionGrant(purpose)?.proof;
  if (!grant) throw Error("Missing grant");
  vi.setSystemTime(Date.now() + 1800000);
  const make = vi.fn(open);
  recordInteraction(grant, purpose, make);
  expect(make).not.toHaveBeenCalled();
  expect(streamingEvent.safeParse({ ...open(), url: "example" }).success).toBe(false);
  expect(
    streamingEvent.safeParse({ ...open(), observation: { action: "open", service: "example" } })
      .success,
  ).toBe(false);
});

it("measures only the current consent period at issue time", () => {
  start(true);
  vi.setSystemTime(Date.now() + 2000);
  stop();
  start(true);
  vi.setSystemTime(Date.now() + 123);
  expect(interactionGrant(purpose)).toMatchObject({ activeForMs: 123 });
});
