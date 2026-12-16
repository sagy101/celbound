import { hash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";

function readFile(path: string) {
  if (!lstatSync(path).isFile()) throw new Error("Expected a regular file at " + path);
  return readFileSync(path);
}

function listLicenses(dir: string): string[] {
  if (!lstatSync(dir).isDirectory()) throw new Error("Expected a directory at " + dir);
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = dir + "/" + entry.name;
    return entry.isDirectory() ? listLicenses(path) : [path];
  });
}

// Match the index-first manifest and bytewise path order on every host.
const licenses = listLicenses("licenses").sort((a, b) =>
  Buffer.compare(Buffer.from(a), Buffer.from(b)),
);
if (!licenses.length) throw new Error("No license files found");
const expected = ["THIRD-PARTY-NOTICES.md", ...licenses].map((path) => {
  if (/[\r\n\\]/u.test(path)) throw new Error("Unsupported license path " + path);
  return hash("sha256", readFile(path)) + "  " + path + "\n";
});
if (!readFile("SHA256SUMS").equals(Buffer.from(expected.join("")))) {
  throw new Error("SHA256SUMS must match the notice index and all license files exactly");
}
