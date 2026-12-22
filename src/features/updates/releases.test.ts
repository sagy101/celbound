import { expect, it } from "vitest";
import { defaultChannel, isRelease, latestRelease } from "./releases";

const rc9 = "v1.0.0-rc.9";
const rc10 = "v1.0.0-rc.10";
const stable = "v1.0.0";

function release(tag: string) {
  return { tag, notes: "Review migration notes." };
}

it("defaults to the installed channel and compares RC numbers numerically", () => {
  expect(defaultChannel(rc9)).toBe("rc");
  expect(defaultChannel(stable)).toBe("stable");
  const candidates = [release(rc10), release(rc9)];
  expect(latestRelease(rc9, "rc", candidates)?.tag).toBe(rc10);
  expect(latestRelease(rc10, "rc", candidates)).toBeNull();
  expect(latestRelease(rc9, "stable", candidates)).toBeNull();
});

it("promotes candidates to stable and prevents a downgrade to an earlier RC", () => {
  const candidates = [release(stable), release(rc10)];
  expect(latestRelease(rc9, "rc", candidates)?.tag).toBe(stable);
  expect(latestRelease(rc9, "stable", candidates)?.tag).toBe(stable);
  expect(latestRelease(stable, "rc", candidates)).toBeNull();
});

it("compares major, minor and patch numbers across release lines", () => {
  const candidates = ["v2.10.0", "v2.9.99", "v2.10.10", "v2.10.9", "v10.1.0-rc.1"].map(release);
  expect(latestRelease(stable, "stable", candidates)?.tag).toBe("v2.10.10");
  expect(latestRelease(stable, "rc", candidates)?.tag).toBe("v10.1.0-rc.1");
});

it.each([
  "dev",
  "0.0.0",
  "v01.0.0",
  "v1.0.0-rc.0",
  "v1.0.0-rc.01",
  "v1.0.0-beta.1",
  "v1.0.0+local",
  "v1.0.0/",
  "v1.0.0\n",
  "v9007199254740993.0.0",
])("refuses unsupported version %j", (value) => {
  expect(isRelease(value)).toBe(false);
});
