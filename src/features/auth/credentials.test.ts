import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { hashPassphrase, verifyPassphrase, passphraseHashFormat } from "../../lib/passphrase";
import { sessionCookie, hasSession, sessionSeconds } from "./session";

describe("owner credentials", () => {
  it("generates salted Argon2id hashes and only accepts the matching input", async () => {
    const pass = randomBytes(24).toString("base64url");
    const hash = await hashPassphrase(pass);
    expect(hash).toMatch(passphraseHashFormat);
    expect(await hashPassphrase(pass)).not.toBe(hash);
    expect(await verifyPassphrase(pass, hash)).toBe(true);
    expect(await verifyPassphrase("different", hash)).toBe(false);
    await expect(verifyPassphrase(pass, "broken")).rejects.toThrow(/hash/i);
  });
});

describe("owner session", () => {
  const key = randomBytes(32).toString("hex");
  const start = 1730000000000;
  it("accepts an issued session until its 90-day expiry, including among other cookies", () => {
    const value = sessionCookie(key, start);
    expect(value).toContain("Max-Age=7776000");
    expect(value).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(hasSession("other=1; " + value, key, start + sessionSeconds * 1000 - 1)).toBe(true);
    expect(hasSession(value, key, start + sessionSeconds * 1000)).toBe(false);
  });
  it("rejects missing, modified, malformed and rotated sessions", () => {
    const value = sessionCookie(key, start);
    for (const cookie of [null, "__Host-tracktv=abc", value.replace(/=\d+/, "=9999999999")]) {
      expect(hasSession(cookie, key, start)).toBe(false);
    }
    expect(hasSession(value, randomBytes(32).toString("hex"), start)).toBe(false);
  });
});
