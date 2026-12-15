import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { inWorktree } from "../src/lib/in-worktree.ts";
import { hashPassphrase } from "../src/lib/passphrase.ts";

const [project, environment, service] = process.argv.slice(2);
const local = project === "--local" && process.argv.length === 3;
const instance = project === "--instance" && process.argv.length === 4 ? environment : undefined;
const railway =
  project && !project.startsWith("--") && environment && service && process.argv.length === 5;
if (!local && !instance && !railway) {
  throw new Error(
    "Usage: pnpm auth:setup --local | --instance <absolute-env-path> | <railway-project-id> <environment> <service>",
  );
}

function ownerDirectory(destination?: string) {
  const xdg = process.env.XDG_CONFIG_HOME;
  const config = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".config");
  if (!isAbsolute(destination ?? config))
    throw Error("Choose an absolute configuration directory outside Git");
  // Resolve existing symlinks before creating even the first missing directory.
  const path = destination ? dirname(destination) : join(config, "tracktv");
  let parent = path;
  while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
  const directory = join(realpathSync(parent), relative(parent, path));
  // An extracted release may have no .git marker. Exclude its Docker build context too.
  const source = join(import.meta.dirname, "..");
  if (inWorktree(directory) || directory === source || directory.startsWith(source + sep))
    throw Error("Keep the owner passphrase outside Git and the release directory");
  return directory;
}

const directory = ownerDirectory(instance);
const envFile = instance ? join(directory, basename(instance)) : ".env";
if (instance && lstatSync(envFile, { throwIfNoEntry: false }))
  throw Error("Instance file already exists. Use a new destination for a new installation.");
const passphrase = randomBytes(24).toString("base64url");
await mkdir(directory, { recursive: true, mode: 0o700 });
const file = join(directory, "owner-" + randomBytes(8).toString("hex") + ".txt");
if (!instance) {
  await writeFile(file, passphrase + "\n", { mode: 0o600, flag: "wx" });
  console.log("Owner passphrase saved to " + file);
}
const config = {
  APP_PASSPHRASE_HASH: await hashPassphrase(passphrase),
  SESSION_SECRET: randomBytes(32).toString("hex"),
};
if (local || instance) {
  const values = Object.entries(config)
    .map(([name, value]) => name + "=" + value)
    .join("\n");
  if (instance) {
    try {
      await using owner = await open(file, "wx", 0o600);
      await using settings = await open(envFile, "wx", 0o600);
      try {
        await owner.writeFile(passphrase + "\n");
        await settings.writeFile(values + "\n");
      } catch (error) {
        // Only clear the two files we opened. Their paths may now point elsewhere.
        await Promise.all([settings.truncate(), owner.truncate()]);
        throw error;
      }
    } catch (cause) {
      throw Error("Setup failed. Keep all files private and retry in a new directory.", { cause });
    }
    console.log("Owner passphrase saved to " + file);
  } else {
    await writeFile(envFile, "DATA_DIR=./data\n" + values + "\n", { mode: 0o600, flag: "wx" });
  }
  console.log(envFile + " created. Use the saved passphrase to unlock Celbound.");
} else if (railway) {
  for (const [name, value] of Object.entries(config)) {
    const result = spawnSync(
      "railway",
      [
        "variable",
        "set",
        "--project",
        project,
        "--environment",
        environment,
        "--service",
        service,
        "--skip-deploys",
        "--stdin",
        name,
      ],
      {
        input: value,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 30000,
      },
    );
    if (result.error || result.status !== 0)
      throw new Error(
        "Railway failed to set " +
          name +
          ". Check the linked target and CLI authentication before retrying.",
      );
  }
  console.log(
    "Both variables are staged. Deploy to activate the new passphrase and expire earlier sessions.",
  );
}
