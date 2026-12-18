import { describe, expect, it, vi } from "vitest";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import { cinemaEnabled, localCinema } from "../../lib/cinema-enabled";
import { bindChoice, confirmChoice, ownerKey } from "./launch.server";
import { createHash } from "node:crypto";

const owner = ownerKey("__Host-tracktv=123.mac", "a".repeat(64));
const candidate = { hash: "a".repeat(40), fileIndex: 3, bytes: 412345 };
const cut = createHash("sha256").update([candidate.hash, 3, 412345].join(":")).digest("hex");
const now = 1234567890000;

describe("subscriber device", () => {
  it("keeps all fresh installs off and does not activate a hosted origin", () => {
    for (const value of [undefined, "false", "true", "0", " 1"]) {
      vi.stubEnv("CELBOUND_CINEMA", value);
      expect(cinemaEnabled()).toBe(false);
    }
    vi.stubEnv("CELBOUND_CINEMA", "1");
    expect(cinemaEnabled()).toBe(true);
    expect(localCinema("localhost")).toBe(true);
    expect(localCinema("127.0.0.1")).toBe(true);
    for (const host of [
      "localhost.example.org",
      "example.org",
      "localhost.invalid",
      "127.0.0.1.example.org",
    ])
      expect(localCinema(host)).toBe(false);
    vi.unstubAllEnvs();
  });
  it("binds the launch to the original exact row, session, time and verified transfer file", () => {
    const choice = bindChoice(owner, cinemaSelected, candidate, now);
    expect(confirmChoice(owner, choice, 412345, now)).toEqual({ target: cinemaSelected, cut });
    expect(confirmChoice(owner, { ...choice, target: cinemaQueue }, 412345, now)).toBeNull();
    expect(confirmChoice(owner, { ...choice, fileIndex: 1 }, 412345, now)).toBeNull();
    expect(confirmChoice(owner, choice, 1, now)).toBeNull();
    expect(confirmChoice(owner, choice, 412345, now - 1)).toBeNull();
    expect(confirmChoice(owner, choice, 412345, now + 600001)).toBeNull();
    expect(
      confirmChoice(ownerKey("__Host-tracktv=456.xyz", "a".repeat(64)), choice, 412345, now),
    ).toBeNull();
    expect(confirmChoice(owner, { ...choice, proof: "" }, 412345, now)).toBeNull();
  });
  it("permits a missing index size only with a verified positive delivery size", () => {
    const choice = bindChoice(owner, cinemaQueue, { ...candidate, bytes: null }, now);
    expect(confirmChoice(owner, choice, 412345, now)?.cut).toBe(cut);
    expect(confirmChoice(owner, choice, 0, now)).toBeNull();
  });
});
