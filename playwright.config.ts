import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  // The login limit persists for the life of this server. Test it after signed-in journeys.
  projects: [
    { name: "app", testIgnore: "**/auth.spec.ts" },
    { name: "auth", testMatch: "**/auth.spec.ts", dependencies: ["app"] },
  ],
  use: { baseURL: "http://127.0.0.1:4186", viewport: { width: 1440, height: 900 } },
  webServer: {
    command: "node --import ./scripts/check-e2e.ts .output/server/index.mjs",
    env: { PORT: "4186", HOST: "127.0.0.1", APP_VERSION: "e2e-runtime.17" },
    url: "http://127.0.0.1:4186/health",
    reuseExistingServer: false,
  },
});
