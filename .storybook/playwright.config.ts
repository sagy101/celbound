import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "../tests/storybook",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:6177",
    viewport: { width: 1024, height: 640 },
    deviceScaleFactor: 1,
  },
  expect: { toHaveScreenshot: { threshold: 0.07, maxDiffPixelRatio: 0.002 } },
  webServer: {
    command: "node tests/storybook/serve.ts",
    cwd: process.cwd(),
    url: "http://127.0.0.1:6177/index.json",
    reuseExistingServer: false,
  },
});
