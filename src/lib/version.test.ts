import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { getAppVersion } from "./version";

describe("getAppVersion", () => {
  it("returns APP_VERSION when set", () => {
    expect(getAppVersion({ APP_VERSION: "v1.2.3" })).toBe("v1.2.3");
  });

  it("falls back to the package.json version when APP_VERSION is unset", () => {
    expect(getAppVersion({})).toBe(pkg.version);
  });

  it("falls back to the package.json version when APP_VERSION is empty", () => {
    expect(getAppVersion({ APP_VERSION: "" })).toBe(pkg.version);
  });
});
