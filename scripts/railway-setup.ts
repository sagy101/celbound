import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import pkg from "../package.json" with { type: "json" };

const notice = `Guided Railway setup is in alpha, including upgrade and backup.
A full live installation and restore from a newly configured R2 bucket still need testing.
For your main library, use the manual instructions in docs/railway.md.`;
const usage = `node scripts/railway-setup.ts [preview|install|upgrade|backup]
Run from a reviewed Git tag. Preview creates no cloud resources.
Run install again to resume. For upgrade, use the new tag's script after verifying a backup.
See docs/railway.md for permissions, costs, recovery and manual setup.`;
const root = join(import.meta.dirname, "..");
const cli = join(root, "node_modules", "@railway", "cli", "bin", "railway");
const version = pkg.devDependencies["@railway/cli"];
const env = {
  HOME: homedir(),
  PATH: process.env.PATH,
  RAILWAY_NO_AUTO_UPDATE: "1",
  RAILWAY_NO_TELEMETRY: "1",
};

async function prompt(message: string, secret = false) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Use an interactive terminal to answer setup prompts.");
  const silent = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output: secret ? silent : process.stdout,
    terminal: true,
    historySize: 0,
  });
  const abort = new AbortController();
  rl.on("SIGINT", () => {
    abort.abort();
  });
  rl.on("close", () => {
    abort.abort();
  });
  try {
    if (secret) process.stdout.write(message + " (hidden): ");
    return await rl.question(secret ? "" : message, { signal: abort.signal });
  } finally {
    rl.close();
    if (secret) process.stdout.write("\n");
  }
}

function pinned() {
  const result = spawnSync(cli, ["--version"], { env, encoding: "utf8", timeout: 10000 });
  return result.status === 0 && result.stdout.trim() === "railway " + version;
}

async function bootstrap() {
  if (!pinned() || !existsSync(join(root, "node_modules/zod"))) {
    if (
      (await prompt(
        "Install this release’s locked dependencies including Railway " +
          version +
          " locally via " +
          pkg.packageManager +
          "? Type yes: ",
      )) !== "yes"
    )
      throw Error("Local installation cancelled.");
    const check = spawnSync("pnpm", ["--version"], { cwd: root, timeout: 20000, encoding: "utf8" });
    if (check.status !== 0 || "pnpm@" + check.stdout.trim() !== pkg.packageManager)
      throw Error("Use " + pkg.packageManager + " as pinned in package.json.");
    const install = spawnSync("pnpm", ["install", "--frozen-lockfile"], {
      cwd: root,
      timeout: 300000,
      stdio: "ignore",
      env: { ...process.env, LEFTHOOK: "0" },
    });
    if (install.status !== 0 || !pinned())
      throw Error("Could not install the pinned local Railway CLI.");
  }
}

async function signIn() {
  const login = spawnSync(cli, ["whoami", "--json"], { env, timeout: 30000, stdio: "ignore" });
  if (login.status !== 0) {
    if (
      (await prompt(
        "Railway sign-in check failed. Open Railway login for an existing account? Type yes: ",
      )) !== "yes"
    )
      throw Error("Sign-in cancelled.");
    if (
      spawnSync(cli, ["login"], {
        env: { ...env, DISPLAY: process.env.DISPLAY },
        timeout: 180000,
        stdio: "inherit",
      }).status !== 0
    )
      throw Error("Railway login failed.");
  }
}

async function main() {
  const [mode = "preview", ...extra] = process.argv.slice(2);
  if (mode === "--help") {
    console.log(notice);
    console.log(usage);
    return;
  }
  if (
    extra.length ||
    !(mode === "preview" || mode === "install" || mode === "upgrade" || mode === "backup")
  )
    throw Error(usage);
  console.warn(notice);
  await bootstrap();
  const { healthy, identify, withRelease } = await import("./railway-setup/release.ts");
  const release = identify(root);
  await signIn();
  const { runSetup } = await import("./railway-setup/install.ts");
  const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  if (!isAbsolute(config)) throw Error("Choose an absolute XDG_CONFIG_HOME outside Git.");
  await withRelease(root, release.source, (directory) =>
    runSetup({
      mode,
      release,
      directory: join(config, "celbound", "railway"),
      io: { ask: prompt, secret: (message) => prompt(message, true), log: console.log },
      health: healthy,
      railway: (args, input) => {
        const response = spawnSync(cli, args, {
          cwd: directory,
          env,
          input,
          encoding: "utf8",
          timeout: 120000,
        });
        if (response.status !== 0)
          throw Error(
            "Railway " +
              String(args[0]) +
              " failed. Check permissions and the dashboard before resuming.",
          );
        return response.stdout;
      },
    }),
  );
}

try {
  await main();
} catch (error) {
  // Schema and child process failures can include raw private inputs.
  console.error(
    error instanceof Error && error.constructor === Error
      ? error.message
      : "Setup stopped. Check access, recorded IDs, service configuration and private files. See docs/railway.md.",
  );
  process.exitCode = 1;
}
