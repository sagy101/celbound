import {
  chmodSync,
  linkSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { PrivateInputError, privateInput } from "../../../../scripts/evaluation-files";
import { readPilotRun } from "../../../../scripts/evaluation-run";
import { readPilotFile } from "./pilot-store";

function fixture(text = "first") {
  const root = mkdtempSync(join(tmpdir(), "private-reader-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "summary.json");
  writeFileSync(path, text, { mode: 0o600 });
  return { root, path, alias: join(root, "alias") };
}

const policy = "Use single-link owner-only inputs outside Git and Docker build directories";

it("refuses a private input owned by a different user", () => {
  const { path } = fixture();
  const owner = vi.spyOn(process, "getuid").mockReturnValueOnce(-1);
  try {
    expect(() => privateInput(path)).toThrow(PrivateInputError);
  } finally {
    owner.mockRestore();
  }
});

it("reads the checked input even if its name is replaced during the ownership check", () => {
  const { path, alias } = fixture();
  const uid = process.getuid?.();
  if (uid === undefined) throw Error("Expected a Unix user ID");
  const owner = vi.spyOn(process, "getuid").mockImplementationOnce(() => {
    renameSync(path, alias);
    writeFileSync(path, "replacement", { mode: 0o600 });
    return uid;
  });
  try {
    expect(privateInput(path)).toBe("first");
  } finally {
    owner.mockRestore();
  }
  expect(privateInput(path)).toBe("replacement");
});

it("resolves private aliases for plain inputs only and checks the resolved directory", () => {
  const { root, path, alias } = fixture();
  symlinkSync(path, alias);
  expect(privateInput(alias)).toBe("first");
  expect(() => readPilotFile(alias)).toThrow();
  writeFileSync(join(root, "Dockerfile"), "");
  expect(() => privateInput(alias)).toThrow(policy);
});

it("keeps each reader's rejection diagnostic and accepts the same file after unlinking", () => {
  const { root, path, alias } = fixture("{}");
  writeFileSync(join(root, "reservation.json"), "{}", { mode: 0o600 });
  writeFileSync(join(root, "recording.json"), "{}", { mode: 0o600 });
  linkSync(path, alias);
  expect(() => privateInput(path)).toThrow(policy);
  expect(() => readPilotFile(path)).toThrow("Expected a private pilot file");
  expect(() => readPilotRun(root, "order")).toThrow("Expected private capture evidence");
  unlinkSync(alias);
  expect(readPilotRun(root, "order").summary).toEqual({});
  chmodSync(path, 0o644);
  expect(() => privateInput(path)).toThrow(policy);
  chmodSync(path, 0o600);
  expect(privateInput(path)).toBe("{}");
});

it("applies inclusive byte limits to pilot files, including zero", () => {
  const { path } = fixture("é");
  expect(readPilotFile(path)).toBe("é");
  expect(readPilotFile(path, 2)).toBe("é");
  expect(() => readPilotFile(path, 1)).toThrow("Expected a private pilot file");
  expect(() => readPilotFile(path, 0)).toThrow("Expected a private pilot file");
  writeFileSync(path, "");
  expect(readPilotFile(path, 0)).toBe("");
});
