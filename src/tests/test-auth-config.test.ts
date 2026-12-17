import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { expect, it } from "vitest";

const runner = {
  PATH: dirname(process.execPath),
  TMPDIR: tmpdir(),
  CI: "1",
  TZ: "UTC",
  PLAYWRIGHT_BROWSERS_PATH: "/fixture/browsers",
};
const privateNames = [
  "TMDB_API_TOKEN",
  "REAL_DEBRID_API_TOKEN",
  "MAL_CLIENT_ID",
  "Myepisodes_KEY",
  "Claude_API_KEY",
  "DISCOVER_MEASUREMENT",
  "DISCOVER_ARCHIVE_MEASUREMENT",
  "DISCOVER_PILOT_DIR",
  "DISCOVER_PILOT_FAMILIES",
  "CELBOUND_EVAL_LEDGER",
  "LIVE_CLAUDE",
  "R2_BUCKET",
  "AWS_SECRET_ACCESS_KEY",
  "RAILWAY_TOKEN",
  "FUTURE_PROVIDER_TOKEN",
];

it("keeps the deployment token out of Vitest workers", () => {
  expect("REAL_DEBRID_API_TOKEN" in process.env).toBe(false);
});

function run(child: string) {
  return spawnSync(
    process.execPath,
    ["scripts/test-auth-config.ts", process.execPath, "-e", child],
    {
      encoding: "utf8",
      timeout: 10000,
      env: {
        ...runner,
        ...Object.fromEntries(privateNames.map((key) => [key, "1"] as const)),
        DATA_DIR: "/fixture/private",
        SESSION_SECRET: "parent",
        APP_PASSPHRASE_HASH: "parent",
        E2E_OWNER_PASSPHRASE: "parent",
      },
    },
  );
}

it("keeps browser and benchmark children independent of live providers, measurements and backups", () => {
  const child = run(`
    const env = process.env;
    const inherited = ${JSON.stringify(privateNames)}.filter(key => key in env);
    const changed = Object.entries(${JSON.stringify(runner)}).filter(([key, value]) => env[key] !== value);
    console.log(JSON.stringify({ inherited, changed }));
  `);
  expect(child.status).toBe(0);
  expect(child.stdout.trim()).toBe(JSON.stringify({ inherited: [], changed: [] }));
});

it("uses disposable auth and cleans up the child database even after a failing command", () => {
  const child = run(`
    const { existsSync } = require("node:fs");
    const env = process.env;
    for (const key of ["SESSION_SECRET", "APP_PASSPHRASE_HASH", "E2E_OWNER_PASSPHRASE"]) {
      if (!env[key] || env[key] === "parent") process.exit(2);
    }
    if (env.DATA_DIR === "/fixture/private" || !existsSync(env.DATA_DIR)) process.exit(3);
    console.log(env.DATA_DIR);
    process.exitCode = 17;
  `);
  expect(child.status).toBe(17);
  expect(existsSync(child.stdout.trim())).toBe(false);
});

// Keep Playwright's actual startup checks but replace the app entry point with an inert signal.
const appServer = `
  const { spawnSync } = require("node:child_process");
  const { command } = require("./playwright.config.ts").default.webServer;
  const entry = ".output/server/index.mjs";
  if (!command.endsWith(entry)) throw Error("Expected the built app");
  const signal = command.slice(0, -entry.length) + '-e "console.log(true)"';
  process.exitCode = spawnSync(signal, { shell: true, stdio: "inherit" }).status ?? 1;
`;

it("requires the disposable test runner before starting the Playwright app", () => {
  const direct = spawnSync(process.execPath, ["-e", appServer], {
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...runner,
      DATA_DIR: "/fixture/tracktv-auth-test-manual",
      E2E_OWNER_PASSPHRASE: "manual",
    },
  });
  expect(direct.status).toBe(1);
  expect(direct.stderr).toContain("pnpm test:e2e");
  expect(direct.stdout).toBe("");

  const wrapped = run(appServer);
  expect(wrapped.status, wrapped.stderr).toBe(0);
  expect(wrapped.stdout.trim()).toBe("true");
});

it.each([
  "DATA_DIR",
  "REAL_DEBRID_API_TOKEN",
  "DISCOVER_MEASUREMENT",
  "DISCOVER_ARCHIVE_MEASUREMENT",
  "DISCOVER_PILOT_DIR",
  "DISCOVER_PILOT_FAMILIES",
])("refuses an injected %s before starting the Playwright app", (key) => {
  const child = run(`process.env.${key} = "1";\n` + appServer);
  expect(child.status).toBe(1);
  expect(child.stderr).toContain("pnpm test:e2e");
  expect(child.stdout).toBe("");
});

it("refuses existing data even in an otherwise valid Playwright fixture", () => {
  const child = run(
    `
    const { join } = require("node:path");
    require("node:fs").writeFileSync(join(process.env.DATA_DIR, "tracktv.sqlite"), "sentinel");
  ` + appServer,
  );
  expect(child.status).toBe(1);
  expect(child.stderr).toContain("pnpm test:e2e");
  expect(child.stdout).toBe("");
});
