import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { recordCinema } from "./cinema.server";
import { researchEvent } from "./events";
import { changeResearch, interval, record, researchStatus } from "./store.server";

const data = setupSuiteDatabase("cinema-lifetime-");

function exportEvents() {
  const parent = mkdtempSync(join(tmpdir(), "private-playback-"));
  onTestFinished(() => {
    rmSync(parent, { recursive: true, force: true });
  });
  const out = join(parent, "out");
  const result = spawnSync(process.execPath, ["scripts/research.ts", "export", data, out], {
    encoding: "utf8",
    env: {},
    timeout: 8000,
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toMatch(/pause|resume|episodeId/);
  const text = readFileSync(join(out, "events.jsonl"), "utf8");
  return text
    .trim()
    .split("\n")
    .map((line) => researchEvent.parse(JSON.parse(line)));
}

function start(days: 90 | 180, cinema?: boolean) {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions: true,
    days,
    ...(cinema && { cinema }),
  });
  return interval("cinema");
}

function stop() {
  changeResearch({ action: "stop", revision: researchStatus().revision });
}

function observe(period: string | null, position: number) {
  recordCinema(
    period,
    cinemaSelected,
    { event: "pause", position, duration: 1400 },
    { mode: "ranges", rewatch: false },
  );
}

it("exports only retained, opted-in sessions across an upgrade and five months of changes", () => {
  // The exporter runs with its own real wall clock, after the simulated history.
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const ago = (days: number) => vi.setSystemTime(now - days * 86400000);
  ago(160);
  vi.stubEnv("CELBOUND_CINEMA", "");
  start(180); // Existing library and media consent, before enabling Cinema.
  record("library", () => ({ kind: "actions", action: "dismiss", tmdbId: 123, animeId: 456 }));
  vi.stubEnv("CELBOUND_CINEMA", "1");
  observe(interval("cinema"), 1);
  ago(150);
  stop();
  observe(start(90, true), 2);
  ago(120);
  stop();
  const previous = start(180, true);
  ago(100);
  observe(previous, 3);
  ago(80);
  stop();
  observe(previous, 4);
  ago(70);
  observe(start(180), 5);
  ago(40);
  stop();
  const current = start(90, true);
  observe(previous, 6);
  ago(1);
  observe(current, 7);
  expect(researchStatus()).toMatchObject({ active: true, gaps: 0, count: 3 });
  const rows = exportEvents();
  expect(rows).toMatchObject([
    { scope: "library", payload: { action: "dismiss" } },
    {
      scope: "cinema",
      interval: previous,
      payload: { position: 3, episodeId: cinemaSelected.episodeId },
    },
    {
      scope: "cinema",
      interval: current,
      payload: { position: 7, episodeId: cinemaSelected.episodeId },
    },
  ]);
});
