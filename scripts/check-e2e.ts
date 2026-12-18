import { lstatSync, readdirSync } from "node:fs";

// Playwright starts the server before any fixture can check the database.
const env = process.env;
if (
  !env.E2E_OWNER_PASSPHRASE ||
  !env.E2E_FIXTURE_DIR ||
  env.DATA_DIR !== env.E2E_FIXTURE_DIR ||
  "REAL_DEBRID_API_TOKEN" in env ||
  "DISCOVER_MEASUREMENT" in env ||
  "DISCOVER_ARCHIVE_MEASUREMENT" in env ||
  "DISCOVER_PILOT_DIR" in env ||
  "DISCOVER_PILOT_FAMILIES" in env ||
  !lstatSync(env.E2E_FIXTURE_DIR, { throwIfNoEntry: false })?.isDirectory() ||
  readdirSync(env.E2E_FIXTURE_DIR).length !== 0
) {
  throw Error("Run pnpm test:e2e to start the app with isolated test data and capture disabled.");
}
