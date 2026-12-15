import { expect, it } from "vitest";
import { createLogger } from "./logger";

it("preserves diagnostic fields and removes credentials from structured records", () => {
  let output = "";
  const logger = createLogger({
    write(line: string) {
      output += line;
    },
  });
  logger.info({
    operation: "refresh",
    token: "secret-token",
    env: {
      Client_ID: "secret-identifier",
      Client_Secret: "secret-unused",
      MAL_CLIENT_ID: "secret-mal",
      Claude_API_KEY: "secret-ai",
      Myepisodes_KEY: "secret-history",
      R2_SECRET_ACCESS_KEY: "secret-backup",
      R2_ACCESS_KEY_ID: "secret-id",
      RAILWAY_TOKEN: "secret-release",
      SESSION_SECRET: "secret-session",
    },
    req: {
      headers: {
        "x-mal-client-id": "secret-mal-header",
        "X-MAL-CLIENT-ID": "secret-mal-header",
        "x-api-key": "secret-model",
        authorization: "secret-auth",
        cookie: "secret-cookie",
      },
    },
    res: { headers: { "set-cookie": "secret-set-cookie" } },
  });
  expect(output).toContain("refresh");
  expect(output).not.toContain("secret-");
});
