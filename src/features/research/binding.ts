import { randomUUID } from "node:crypto";
import { existsSync, statSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The database alone must never be sufficient to resume collection after a restore.
export function bindingPath(dir: string) {
  return join(dir, ".research-binding");
}
// A file copy gets a new inode. Never send this local marker to the client or an export.
function marker(dir: string, binding: string, file: string) {
  const inode = statSync(join(dir, "tracktv.sqlite"), { bigint: true }).ino;
  const { ino, birthtimeNs } = statSync(file, { bigint: true });
  return [binding, inode, ino, birthtimeNs].join(".");
}
export function matchesBinding(dir: string, binding: string) {
  const file = bindingPath(dir);
  return existsSync(file) && readFileSync(file, "utf8") === marker(dir, binding, file);
}
export function rotateBinding(dir: string, binding: string) {
  const temporary = bindingPath(dir) + "." + randomUUID();
  try {
    writeFileSync(temporary, "", { mode: 0o600, flag: "wx" });
    writeFileSync(temporary, marker(dir, binding, temporary), { flag: "r+", flush: true });
    renameSync(temporary, bindingPath(dir));
  } finally {
    rmSync(temporary, { force: true });
  }
}
