import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { getAppVersion } from "./version";

describe("getAppVersion", () => {
  it("identifies the production release without claiming dev builds are published", () => {
    expect(getAppVersion({ NODE_ENV: "production" })).toBe("v1.0.0-rc.10");
    expect(getAppVersion({ NODE_ENV: "production", APP_VERSION: "" })).toBe("v1.0.0-rc.10");
    expect(getAppVersion({ NODE_ENV: "production", APP_VERSION: "dev" })).toBe("dev");
    expect(getAppVersion({ NODE_ENV: "development" })).toBe(pkg.version);
  });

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
