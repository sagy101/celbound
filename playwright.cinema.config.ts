import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4194";

export default defineConfig({
  testDir: "./tests/cinema",
  workers: 1,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
    launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] },
  },
  webServer: {
    command: "node --import ./scripts/check-cinema-e2e.ts .output/server/index.mjs",
    env: { PORT: "4194", HOST: "127.0.0.1" },
    url: baseURL + "/health",
    reuseExistingServer: false,
  },
});
