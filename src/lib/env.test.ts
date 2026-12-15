import { describe, expect, it } from "vitest";
import { readEnv } from "./env";
import { ConfigurationError } from "./errors";

const lock = {
  SESSION_SECRET: "a".repeat(64),
  APP_PASSPHRASE_HASH: "$argon2id$v=19$m=65536,t=3,p=1$" + "A".repeat(22) + "$" + "A".repeat(43),
};

describe("startup configuration", () => {
  it("accepts a local data directory without external service credentials", () => {
    expect(readEnv({ DATA_DIR: "/data", ...lock })).toEqual({ DATA_DIR: "/data", ...lock });
  });

  it.each([{}, { DATA_DIR: "  " }])("identifies missing or empty DATA_DIR", (source) => {
    expect(() => readEnv(source)).toThrow(ConfigurationError);
    expect(() => readEnv(source)).toThrow(/DATA_DIR/);
  });
});

it.each(["SESSION_SECRET", "APP_PASSPHRASE_HASH"])("rejects missing and malformed %s", (field) => {
  for (const value of [undefined, "bad"])
    expect(() => readEnv({ DATA_DIR: "/data", ...lock, [field]: value })).toThrow(field);
});
