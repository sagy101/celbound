import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { runCapture } from "../../../../scripts/paid-comparison";
import { digest, freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

async function fixture(adaptive = false) {
  const root = mkdtempSync(join(tmpdir(), "paired-receipts-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const directory = join(root, "run");
  const input = join(root, "manifest.json");
  const labels = join(root, "labels.json");
  const manifest = freeze([sample()]);
  writeFileSync(input, JSON.stringify(manifest), { mode: 0o600 });
  writeFileSync(labels, JSON.stringify(sampleOutcomes(manifest)), { mode: 0o600 });
  const args = adaptive
    ? ["--adaptive-pilot", input, "--out", directory, "--max-usd", "1.00"]
    : [
        "--live",
        input,
        "--out",
        directory,
        "--arms",
        "deployed,rubric",
        "--draws",
        "1",
        "--max-usd",
        "0.10",
      ];
  const summary = await runCapture(args, "fictional", (url, init) => {
    if (z.string().parse(url).endsWith("/count_tokens"))
      return Promise.resolve(Response.json({ input_tokens: 500 }));
    const request = z.object({ model: z.string() }).parse(JSON.parse(z.string().parse(init?.body)));
    return Promise.resolve(
      Response.json({
        model: request.model,
        usage: { input_tokens: 500, output_tokens: 21 },
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"order":[1,2,3,4,5,6,7,8,9,10,11,12]}' }],
      }),
    );
  });
  const arms = adaptive ? ["sonnetMedium", "adaptive"] : ["deployed", "rubric"];
  const verify = () =>
    spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/eval-discover.ts",
        "--paired-json",
        input,
        labels,
        "--run",
        directory,
        ...arms,
      ],
      { env: {}, encoding: "utf8", timeout: 10000 },
    );
  function denied() {
    const result = verify();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(root);
  }
  return { directory, summary, verify, denied };
}

it.each([false, true])(
  "verifies the entire run reservation for a pair (adaptive %s)",
  async (adaptive) => {
    const { summary, verify } = await fixture(adaptive);
    const result = verify();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      apiCalls: 0,
      capture: { sha256: digest(summary), accounting: summary.accounting },
    });
  },
);

it.each(["attempts", "reservedNanoUsd", "hash", "missing"])(
  "refuses a mismatched run reservation (%s)",
  async (field) => {
    const { directory, summary, denied } = await fixture(true);
    const path = join(directory, "reservation.json");
    const { attempts, reservedNanoUsd } = summary.accounting;
    const fingerprints = summary.variants.map((v) => v.fingerprint);
    if (field === "missing") rmSync(path);
    else
      writeFileSync(
        path,
        JSON.stringify({
          attempts: attempts + Number(field === "attempts"),
          reservedNanoUsd: reservedNanoUsd + Number(field === "reservedNanoUsd") * 300,
          hash: digest(field === "hash" ? fingerprints.toReversed() : fingerprints),
        }),
      );
    denied();
  },
);

it.each(["journal", "directory", "file", "symlink", "hard link"])(
  "withholds an interrupted or exposed run (%s)",
  async (fault) => {
    const { directory, denied } = await fixture();
    if (fault === "journal")
      writeFileSync(join(directory, "partial.jsonl"), "{}\n", { mode: 0o600 });
    if (fault === "directory") chmodSync(directory, 0o755);
    if (fault === "file") chmodSync(join(directory, "deployed.receipt.json"), 0o644);
    if (fault === "symlink") {
      const path = join(directory, "reservation.json");
      renameSync(path, directory + "-original");
      symlinkSync(directory + "-original", path);
    }
    if (fault === "hard link")
      linkSync(join(directory, "rubric.recording.json"), directory + "-copy");
    denied();
  },
);
