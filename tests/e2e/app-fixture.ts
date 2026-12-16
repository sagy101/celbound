import type { Page } from "@playwright/test";
import Database from "better-sqlite3";
import { basename, join } from "node:path";

export function testDatabase() {
  const dir = process.env.DATA_DIR;
  if (!dir || !basename(dir).startsWith("tracktv-auth-test-"))
    throw Error("Requires isolated browser test database");
  return new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
}

export function testPassphrase() {
  const pass = process.env.E2E_OWNER_PASSPHRASE;
  if (!pass) throw Error("Requires isolated browser test credentials");
  return pass;
}

export async function unlockHome(page: Page, pass = testPassphrase()) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(pass);
  await page.getByRole("button", { name: "Unlock" }).click();
}
