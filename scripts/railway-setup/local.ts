import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { inWorktree } from "../../src/lib/in-worktree.ts";
import { passphraseHashFormat, verifyPassphrase } from "../../src/lib/passphrase.ts";
import { isRelease } from "../../src/features/updates/releases.ts";
import { r2Schema } from "./r2.ts";

export const id = z.uuid();
export const hostname = z.string().regex(/^[a-z0-9-]+\.up\.railway\.app$/);
export const record = z.strictObject({
  workspace: id,
  name: z.string().regex(/^celbound-[0-9a-f]{16}$/),
  version: z.string().refine(isRelease),
  source: z.string().regex(/^[0-9a-f]{40}$/),
  phase: z.enum(["install", "upgrade", "backup", "check", "ready"]),
  pending: z.enum(["project", "service", "volume", "domain", "deployment"]).optional(),
  project: id.optional(),
  environment: id.optional(),
  service: id.optional(),
  volume: id.optional(),
  domainId: id.optional(),
  domain: hostname.optional(),
  deployment: id.optional(),
  staged: z.enum(["new", "pending", "saved"]).default("new"),
});
export type Installation = z.infer<typeof record>;
export const providers = z.strictObject({
  token: z
    .string()
    .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/)
    .optional(),
  r2: r2Schema.optional(),
});
export type Providers = z.infer<typeof providers>;

function privatePath(path: string, directory = false) {
  const info = lstatSync(path);
  if (
    !(directory ? info.isDirectory() : info.isFile()) ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw Error("Use a private owner-only setup directory and files. Refusing links.");
}
export function checkDirectory(directory: string) {
  let dir = directory;
  while (!lstatSync(dir, { throwIfNoEntry: false })) dir = dirname(dir);
  if (inWorktree(join(realpathSync(dir), relative(dir, directory))))
    throw Error("Keep Railway setup outside Git and build directories.");
  if (dir === directory) privatePath(directory, true);
}
export function privateFile(directory: string, name: string) {
  const path = join(directory, name);
  privatePath(path);
  return readFileSync(path, "utf8");
}
export function save(directory: string, name: string, data: Installation | Providers) {
  const temp = join(directory, randomUUID());
  writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(temp, join(directory, name));
}
export function createOwner(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkDirectory(directory);
  if (readdirSync(directory).length)
    throw Error("Setup directory is occupied. Inspect the private files before retrying.");
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../auth-setup.ts"), "--instance", join(directory, "railway.env")],
    { stdio: "ignore", timeout: 30000 },
  );
  if (result.status !== 0)
    throw Error("Local credential creation failed. Preserve the private directory for inspection.");
}
export async function owner(directory: string) {
  const files = readdirSync(directory).filter((name) => /^owner-[0-9a-f]{16}\.txt$/.test(name));
  const [file] = files;
  if (!file || files.length !== 1) throw Error("Expected one private owner file.");
  const { APP_PASSPHRASE_HASH, SESSION_SECRET } = z
    .strictObject({
      APP_PASSPHRASE_HASH: z.string().regex(passphraseHashFormat),
      SESSION_SECRET: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(
      Object.fromEntries(
        privateFile(directory, "railway.env")
          .trim()
          .split("\n")
          .map((line) => {
            const eq = line.indexOf("=");
            return [line.slice(0, eq), line.slice(eq + 1)];
          }),
      ),
    );
  if (!(await verifyPassphrase(privateFile(directory, file).trim(), APP_PASSPHRASE_HASH)))
    throw Error("The local owner files do not match.");
  return { file, values: { APP_PASSPHRASE_HASH, SESSION_SECRET } };
}
