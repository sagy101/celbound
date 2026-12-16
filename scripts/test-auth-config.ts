import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassphrase } from "../src/lib/passphrase.ts";

// Pass only runner settings. A newly configured provider or measurement must stay out of tests.
const runnerKeys = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "USERPROFILE",
  "LOCALAPPDATA",
  "SystemRoot",
  "LANG",
  "LC_ALL",
  "TZ",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "CI",
  "NODE_ENV",
  "FORCE_COLOR",
  "NO_COLOR",
  "DEBUG",
  "PWDEBUG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PLAYWRIGHT_HTML_OUTPUT_DIR",
  "PLAYWRIGHT_HTML_OPEN",
];

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Expected --write-env <path> or a test command");
const passphrase = randomBytes(24).toString("base64url");
const auth = {
  APP_PASSPHRASE_HASH: await hashPassphrase(passphrase),
  SESSION_SECRET: randomBytes(32).toString("hex"),
};
if (command === "--write-env") {
  const [file] = args;
  if (!file) throw new Error("Expected a new file path");
  writeFileSync(
    file,
    Object.entries(auth)
      .map(([key, value]) => key + "=" + value)
      .join("\n") + "\n",
    { flag: "wx", mode: 0o600 },
  );
} else {
  const runner: NodeJS.ProcessEnv = {};
  for (const key of runnerKeys) runner[key] = process.env[key];
  const directory = mkdtempSync(join(tmpdir(), "tracktv-auth-test-"));
  try {
    const result = spawnSync(command, args, {
      env: {
        ...runner,
        ...auth,
        DATA_DIR: directory,
        E2E_FIXTURE_DIR: directory,
        E2E_OWNER_PASSPHRASE: passphrase,
      },
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
