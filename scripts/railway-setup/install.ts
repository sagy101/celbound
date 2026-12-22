import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { latestRelease } from "../../src/features/updates/releases.ts";
import {
  checkDirectory,
  createOwner,
  hostname,
  id,
  owner,
  privateFile,
  providers,
  record,
  save,
  type Installation,
  type Providers,
} from "./local.ts";
import { checkTarget, configure, createResource, deploy, stage, type Railway } from "./railway.ts";
import { r2Schema, setupR2, verifyEmptyR2 } from "./r2.ts";

export interface Setup {
  mode: "preview" | "install" | "upgrade" | "backup";
  release: { version: string; source: string };
  directory: string;
  io: Parameters<typeof setupR2>[0];
  railway: Railway;
  health: (url: string, version: string) => Promise<boolean>;
}
async function confirm({ io }: Setup, message: string) {
  if (!/^yes$/i.test((await io.ask(message + " Type yes to continue: ")).trim()))
    throw Error("Cancelled. No further changes.");
}

async function preview(setup: Setup, saved?: Installation) {
  const { io, release, railway } = setup;
  const { workspaces } = z
    .object({ workspaces: z.array(z.object({ id, name: z.string() })) })
    .parse(JSON.parse(railway(["whoami", "--json"])));
  for (const workspace of workspaces) io.log(JSON.stringify(workspace.name) + " " + workspace.id);
  const workspace =
    saved?.workspace ??
    (workspaces.length === 1 ? workspaces[0]?.id : await io.ask("Enter your workspace ID: "));
  if (!workspace || !workspaces.some((w) => w.id === workspace))
    throw Error("Workspace unavailable. Check access and sign-in.");
  const state =
    saved ??
    record.parse({
      workspace,
      name: "celbound-" + randomBytes(8).toString("hex"),
      ...release,
      phase: "install",
    });
  io.log(`Celbound ${release.version} from ${release.source} on workspace ${workspace}
${state.project ? "Recorded" : "New private"} project ${state.name} ${state.project ?? ""}
production ${state.environment ?? ""} · celbound service ${state.service ?? ""} · one writer · /data volume ${state.volume ?? ""} · HTTPS ${state.domain ?? "on port 3000"}
Requires project, service, volume, variable, domain and deployment permissions.
Hobby starts at US$5/month including usage. Compute, storage, traffic and backups can cost more. Check https://docs.railway.com/pricing/plans and set a budget first.
Optional TMDB search and Cloudflare R2 backups. AniList recommendations, MAL scores, Wikidata links and paid Claude stay off by default. See docs/railway.md.
Cleanup after testing: verify IDs, remove only this new project and its volume in Railway, then remove any dedicated test bucket and revoke test keys separately.`);
  return state;
}

async function integrations({ io }: Setup): Promise<Providers> {
  io.log(
    "To search and add shows, get your TMDB API Read Access Token at https://www.themoviedb.org/settings/api. It will be checked with TMDB and saved privately. Enter skips it.",
  );
  const token = await io.secret("TMDB token without Bearer (optional)");
  if (token) {
    if (!providers.shape.token.safeParse(token).success) throw Error("Invalid TMDB token format.");
    const response = await fetch("https://api.themoviedb.org/3/authentication", {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (
      response.status !== 200 ||
      !z.object({ success: z.literal(true) }).safeParse(await response.json()).success
    )
      throw Error("TMDB validation failed. Check token or skip for now.");
  } else io.log("TMDB skipped. Configure TMDB_API_TOKEN later to add shows.");
  return { token: token || undefined, r2: await setupR2(io) };
}

function ensureUnused(setup: Setup, state: Installation) {
  const projects = z
    .array(z.object({ name: z.string() }))
    .parse(JSON.parse(setup.railway(["list", "--json"])));
  if (projects.some((p) => p.name === state.name))
    throw Error("Project name occupied. Check the private record before retrying.");
}

function checkpoint(setup: Setup, state: Installation) {
  save(setup.directory, "install.json", state);
}

function acceptDeployment(state: Installation, deployment: string) {
  if (deployment === state.deployment)
    throw Error(
      "This is the previous deployment. Confirm the new successful deployment ID before resuming.",
    );
  state.deployment = deployment;
  state.phase = "check";
}

// An interrupted non-idempotent command may have succeeded. Require a matching
// receipt from the dashboard instead of blindly repeating the command.
async function reconcile(setup: Setup, state: Installation) {
  const key = state.pending;
  if (!key) return;
  const { io } = setup;
  io.log(
    "Interrupted " +
      key +
      " creation. Inspect the exact project in Railway. Enter only the ID you verified was created by that run. Leave blank if unsure.",
  );
  const value = id.parse(await io.ask("Recovered " + key + " ID: "));
  const recovered = { ...state };
  if (key === "deployment") acceptDeployment(recovered, value);
  else if (key === "domain") {
    recovered.domainId = value;
    recovered.domain = hostname.parse(await io.ask("Generated domain hostname: "));
  } else {
    recovered[key] = value;
    if (key === "project")
      recovered.environment = id.parse(await io.ask("Production environment ID: "));
  }
  checkTarget(setup.railway, recovered);
  delete recovered.pending;
  checkpoint(setup, recovered);
  return recovered;
}

function provision(setup: Setup, state: Installation) {
  for (const kind of ["project", "service", "volume", "domain"] as const) {
    if (state[kind]) continue;
    if (kind === "project") ensureUnused(setup, state);
    else checkTarget(setup.railway, state);
    state.pending = kind;
    checkpoint(setup, state);
    Object.assign(state, createResource(setup.railway, state, kind));
    delete state.pending;
    checkpoint(setup, state);
    setup.io.log("Created " + kind + " " + String(state[kind]));
  }
}

async function stageSettings(
  setup: Setup,
  state: Installation,
  options: Providers,
  auth: Awaited<ReturnType<typeof owner>>,
) {
  const { railway } = setup;
  const current = checkTarget(railway, state);
  const identity = { APP_VERSION: state.version };
  const values =
    state.phase === "upgrade"
      ? identity
      : state.phase === "backup"
        ? options.r2
        : {
            ...identity,
            ...auth.values,
            PORT: "3000",
            DATA_DIR: "/data",
            ...options.r2,
            ...(options.token ? { TMDB_API_TOKEN: options.token } : {}),
          };
  if (!values) throw Error("Missing backup settings.");
  const existing = current.variables
    .map((v) => v.name)
    .filter((name) => state.phase === "install" || name.startsWith("R2_"));
  if (state.phase !== "upgrade" && existing.length) {
    const expected = Object.keys(values);
    if (
      state.staged !== "pending" ||
      expected.length !== existing.length ||
      !expected.every((key) => existing.includes(key))
    )
      throw Error("Unexpected settings. Refusing to replace them.");
    await confirm(
      setup,
      "Railway has the expected variable names after an interrupted write. Confirm these are the original settings and nobody changed them?",
    );
  } else {
    if (state.phase === "install") configure(railway, state);
    if (options.r2 && state.phase !== "upgrade") verifyEmptyR2(options.r2);
    state.staged = "pending";
    checkpoint(setup, state);
    stage(railway, state, values);
  }
  state.staged = "saved";
  checkpoint(setup, state);
}

async function upload(setup: Setup, state: Installation, options: Providers) {
  const { railway, io } = setup;
  const secrets = ["APP_PASSPHRASE_HASH", "SESSION_SECRET"];
  if (options.token) secrets.push("TMDB_API_TOKEN");
  if (options.r2) secrets.push("R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY");
  io.log(
    "Keep your local recovery files safe. In Railway Variables, choose Seal for " +
      secrets.join(", ") +
      ".",
  );
  await confirm(
    setup,
    `Review ${state.version} for project ${String(state.project)} and service ${String(state.service)}. Confirm one writer, /data, no unrelated changes and upload now?`,
  );
  const target = checkTarget(railway, state);
  const required = new Set([
    "APP_VERSION",
    "DATA_DIR",
    "PORT",
    ...secrets,
    ...Object.keys(options.r2 ?? {}),
  ]);
  if (
    [...required].some((key) => !target.variables.some((v) => v.name === key)) ||
    (state.phase === "install" && target.variables.some((v) => !required.has(v.name)))
  )
    throw Error("Missing or unexpected service settings. Inspect Variables before upload.");
  if (
    target.replicas !== 1 ||
    secrets.some((name) => !target.variables.some((v) => v.name === name && v.isSealed))
  )
    throw Error(
      "Check one replica and seal every required secret in Railway. Retry after verifying.",
    );
  if (options.r2 && state.phase !== "upgrade") verifyEmptyR2(options.r2);
  state.pending = "deployment";
  checkpoint(setup, state);
  acceptDeployment(state, deploy(railway, state));
  delete state.pending;
  checkpoint(setup, state);
}

async function waitForDeployment(run: Railway, state: Installation) {
  const deadline = Date.now() + 600000;
  const pending = new Set(["BUILDING", "DEPLOYING", "INITIALIZING", "QUEUED", "WAITING"]);
  while (Date.now() < deadline) {
    const { status } = checkTarget(run, state);
    if (status === "SUCCESS") return;
    if (!status || !pending.has(status)) break;
    await sleep(5000);
  }
  throw Error(
    "The recorded deployment did not succeed. Inspect its status and rerun to recheck without deploying again.",
  );
}

function backupStatus(variables: { name: string }[], recorded: boolean) {
  const names = variables.map((v) => v.name).filter((name) => name.startsWith("R2_"));
  if (!recorded && !names.length)
    return "No R2 variables on Railway. Run backup later and verify a restore.";
  const missing = Object.keys(r2Schema.shape).filter((name) => !names.includes(name));
  if (missing.length)
    return `Missing ${missing.join(", ")} on Railway. Review R2 settings before relying on backups.`;
  const local = recorded ? "R2 configured through guided setup." : "No local R2 settings recorded.";
  return `Railway lists all required R2 variables. ${local} Replication and isolated restore still need verification.`;
}

async function verify(setup: Setup, state: Installation, options: Providers) {
  const url = "https://" + hostname.parse(state.domain);
  await waitForDeployment(setup.railway, state);
  const healthy = await setup.health(url + "/health", state.version);
  const target = healthy && checkTarget(setup.railway, state);
  if (!target || target.status !== "SUCCESS")
    throw Error(
      "Deployment or HTTPS health failed. Inspect the build and volume. Rerun to recheck without redeploying. See docs/railway.md before rollback.",
    );
  state.phase = "ready";
  checkpoint(setup, state);
  setup.io
    .log(`Verified HTTPS health and release ${state.version}. Unlock ${url}/login with your local passphrase.
Check Library before editing. Expect an empty first install or your known progress after an upgrade.
Follow docs/railway.md to mark one episode, restart and verify persistence. Reload older tabs.
${backupStatus(target.variables, Boolean(options.r2))}
For updates, review a new release, verify a backup and run its railway-setup.ts upgrade.`);
}

async function reviewRunningService(setup: Setup, state: Installation) {
  const current = checkTarget(setup.railway, state, true);
  if (setup.mode === "backup" && current.variables.some((v) => v.name.startsWith("R2_")))
    throw Error("Found existing R2 settings. Refusing to change them.");
  const url = "https://" + hostname.parse(state.domain) + "/health";
  if (
    !current.deployment ||
    current.status !== "SUCCESS" ||
    current.replicas !== 1 ||
    !(await setup.health(url, state.version))
  )
    throw Error(
      "Check the current deployment, single writer and installed release health before continuing.",
    );
  if (current.deployment !== state.deployment) {
    const answer = await setup.io.ask(
      "Deployment changed. If you made this redeploy, verify the service and volume and enter the latest successful deployment ID from Railway. Otherwise stop: ",
    );
    if (answer !== current.deployment) throw Error("Deployment ID mismatch. No settings changed.");
    state.deployment = current.deployment;
    checkpoint(setup, state);
  }
}

async function prepare(setup: Setup, state: Installation, options: Providers) {
  const { mode, release, io, directory } = setup;
  const same = state.source === release.source && state.version === release.version;
  if (state.phase === "ready" && mode === "upgrade" && !same) {
    if (!latestRelease(state.version, "rc", [{ tag: release.version, notes: "" }]))
      throw Error("Expected a newer release.");
    await reviewRunningService(setup, state);
    await confirm(
      setup,
      "Upgrade from " +
        state.version +
        " after stopping edits, recording progress and checking backup and rollback compatibility?",
    );
    Object.assign(state, release, { phase: "upgrade", staged: "new" });
    checkpoint(setup, state);
  } else if (!same)
    throw Error("Resume from the recorded release or choose upgrade for a newer tag.");
  else if (state.phase !== "ready" && state.phase !== "check") {
    if (mode !== state.phase) throw Error("Resume the recorded " + state.phase + " operation.");
    await confirm(setup, "Resume the recorded " + state.phase + " operation?");
  }
  if (mode === "backup" && !options.r2 && (state.phase === "ready" || state.phase === "backup")) {
    await reviewRunningService(setup, state);
    const r2 = await setupR2(io);
    if (!r2) return false;
    await confirm(setup, "Stage R2 on this installation and prepare to redeploy?");
    state.phase = "backup";
    state.staged = "new";
    checkpoint(setup, state);
    options.r2 = r2;
    save(directory, "providers.json", options);
  }
  return true;
}

async function apply(setup: Setup, state: Installation, isNew: boolean) {
  const { mode, directory, io } = setup;
  if (isNew) {
    if (mode !== "install") throw Error("No recorded installation. Install first.");
    await confirm(setup, "Create these new billable resources and local owner credentials?");
    const options = await integrations(setup);
    createOwner(directory);
    save(directory, "providers.json", options);
    checkpoint(setup, state);
  }
  const auth = await owner(directory);
  io.log("Keep recovery files private: " + directory + " (passphrase in " + auth.file + ")");
  const options = providers.parse(JSON.parse(privateFile(directory, "providers.json")));
  if (!isNew && !(await prepare(setup, state, options))) return;
  const target = (await reconcile(setup, state)) ?? state;
  if (target.phase !== "ready" && target.phase !== "check") {
    if (target.phase === "install") provision(setup, target);
    if (target.staged !== "saved") await stageSettings(setup, target, options, auth);
    await upload(setup, target, options);
  }
  await verify(setup, target, options);
}

export async function runSetup(setup: Setup) {
  const { directory } = setup;
  checkDirectory(directory);
  const path = join(directory, "install.json");
  const raw = existsSync(path) ? privateFile(directory, "install.json") : undefined;
  const saved = raw === undefined ? undefined : record.parse(JSON.parse(raw));
  const state = await preview(setup, saved);
  if (setup.mode === "preview") return;
  const lock = directory + ".lock";
  mkdirSync(join(directory, ".."), { recursive: true, mode: 0o700 });
  mkdirSync(lock, { mode: 0o700 });
  try {
    if (
      existsSync(path) !== Boolean(saved) ||
      (saved && privateFile(directory, "install.json") !== raw)
    )
      throw Error("Setup changed. Retry from the latest record.");
    await apply(setup, state, !saved);
  } finally {
    rmdirSync(lock);
  }
}
