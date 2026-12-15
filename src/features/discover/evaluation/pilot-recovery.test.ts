import {
  chmodSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { pilotInputs } from "../../../../scripts/pilot-inputs";
import { runCapture } from "../../../../scripts/paid-comparison";
import { storePilot, withholdPilot } from "./pilot-store";
import { pendingName, windowName } from "./pilot-window";
import { freeze, digest } from "./snapshot";
import { sample } from "./synthetic";

function trial() {
  const dir = mkdtempSync(join(tmpdir(), "pilot-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const input = sample();
  const key = digest([1]);
  const publication = {
    key,
    saved: freeze([input]),
    signature: digest([2]),
    mappings: new Map(
      input.candidates.flatMap((c) => (c.tmdbId === null ? [] : [[c.id, c.tmdbId] as const])),
    ),
  };
  const paths = () => readdirSync(dir).map((file) => join(dir, file));
  storePilot(dir, publication);
  const entry = join(dir, "case-" + key + ".json");
  const window = join(dir, windowName);
  return { dir, publication, entry, window, paths };
}

it("preserves a conflict when the other writer finishes and removes its own claim", () => {
  const { dir, publication, paths } = trial();
  const claim = join(dir, pendingName);
  writeFileSync(claim, "other writer", { mode: 0o600 });
  expect(() => {
    storePilot(dir, publication);
  }).toThrow();
  expect(readFileSync(claim, "utf8")).toBe("other writer");
  unlinkSync(claim);
  expect(existsSync(join(dir, windowName))).toBe(false);
  expect(() => pilotInputs(paths())).toThrow();
  expect(() => {
    storePilot(dir, publication);
  }).toThrow();
});

it("refuses partial exports even if an interrupted writer was left out of the command", () => {
  const { dir, paths } = trial();
  const files = paths();
  writeFileSync(join(dir, pendingName), "", { mode: 0o600 });
  expect(() => pilotInputs(files)).toThrow();
  expect(() => pilotInputs(paths())).toThrow();
});

it("refuses a missing, duplicated or altered case or index", () => {
  const { entry, window, publication, paths } = trial();
  expect(pilotInputs(paths())).toEqual([publication.saved]);
  expect(() => pilotInputs([entry])).toThrow();
  expect(() => pilotInputs([window])).toThrow();
  expect(() => pilotInputs([entry, entry, window])).toThrow();
  const original = readFileSync(entry);
  writeFileSync(entry, JSON.stringify({ capture: freeze([{ ...sample(), caseId: 45 }]) }));
  expect(() => pilotInputs(paths())).toThrow();
  writeFileSync(entry, original);
  const checkpoint = readFileSync(window, "utf8");
  expect(checkpoint).not.toMatch(/Quiet|events|context|features|manual|caseId|genres/);
  writeFileSync(window, checkpoint.replace(publication.signature, digest([4])));
  expect(() => pilotInputs(paths())).toThrow();
});

it.each(["entry", "window"] as const)("refuses a second hard link to the pilot %s", (part) => {
  const exported = trial();
  // A name inside the export would fail the completeness check on its own.
  const alias = exported.dir + ".alias";
  linkSync(exported[part], alias);
  try {
    expect(() => pilotInputs(exported.paths())).toThrow("Expected a private pilot file");
  } finally {
    unlinkSync(alias);
  }
  expect(pilotInputs(exported.paths())).toEqual([exported.publication.saved]);
});

it("refuses links and relaxed permissions on an automated export", () => {
  const { dir, entry, window, paths } = trial();
  chmodSync(window, 0o644);
  expect(() => pilotInputs(paths())).toThrow();
  chmodSync(window, 0o600);
  chmodSync(dir, 0o755);
  expect(() => pilotInputs(paths())).toThrow();
  chmodSync(dir, 0o700);
  const elsewhere = mkdtempSync(join(tmpdir(), "pilot-link-"));
  const other = join(elsewhere, "private");
  onTestFinished(() => {
    rmSync(elsewhere, { recursive: true, force: true });
  });
  writeFileSync(other, readFileSync(entry), { mode: 0o600 });
  unlinkSync(entry);
  symlinkSync(other, entry);
  expect(() => pilotInputs([entry, window])).toThrow();
});

it("bounds new mappings even when every visit repeats the same ballot", () => {
  const { dir, publication, paths } = trial();
  const mappings = new Map(publication.mappings);
  for (let i = 100; i < 4200; i++) mappings.set(i, i);
  expect(() => {
    storePilot(dir, { ...publication, mappings });
  }).toThrow();
  expect(() => pilotInputs(paths())).toThrow();
});

it("withdrawal removes all evidence together and a fresh window starts independently", () => {
  const { dir, paths } = trial();
  const files = paths();
  rmSync(dir, { recursive: true });
  expect(files.some((file) => existsSync(file))).toBe(false);
  const next = trial();
  expect(pilotInputs(next.paths())).toEqual([next.publication.saved]);
});

it("refuses a raw capture before token counting, reservations or spending", async () => {
  const { dir, entry } = trial();
  const output = join(dir, "run");
  const send = vi.fn<typeof fetch>();
  await expect(
    runCapture(
      [
        "--live",
        entry,
        "--out",
        output,
        "--arms",
        "deployed,rubric",
        "--draws",
        "3",
        "--max-usd",
        "0.10",
      ],
      "fictional",
      send,
    ),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(existsSync(output)).toBe(false);
});

it("withdraws the index when a replay fails after a successful visit", () => {
  const { dir, window } = trial();
  withholdPilot(dir, sample().cutoff);
  expect(existsSync(window)).toBe(false);
});

it("does not republish an index after another visitor reports an interruption", () => {
  const { dir, window, publication } = trial();
  const mappings = new Map(publication.mappings);
  // At this point the writer has withdrawn the prior index to check mappings.
  vi.spyOn(mappings, Symbol.iterator).mockImplementationOnce(() => {
    withholdPilot(dir, sample().cutoff);
    return publication.mappings[Symbol.iterator]();
  });
  storePilot(dir, { ...publication, mappings });
  expect(existsSync(window)).toBe(false);
});

it("withdraws the last index on conflict even if someone copies only completed files", () => {
  const { dir, publication, window } = trial();
  const mappings = new Map(publication.mappings);
  mappings.set(1, 7000);
  expect(() => {
    storePilot(dir, { ...publication, mappings });
  }).toThrow();
  expect(existsSync(window)).toBe(false);
});
