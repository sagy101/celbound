import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

function run(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/eval-discover.ts", ...args],
    { env: {}, encoding: "utf8", timeout: 10000 },
  );
}

it.each([
  ["--paired", "Cannot validate paired report"],
  ["--paired-json", "Cannot validate paired report"],
  ["--report-json", "Cannot read or validate the report manifest and outcomes"],
  ["--verify-order-pilot", "Cannot verify the fictional order study"],
  ["--check-confirmation", "Use --check-confirmation"],
  ["--confirm-json", "Cannot verify the private confirmation files"],
  ["--verify-pool-screen", "Cannot prepare or verify the fictional pool screen"],
  ["--trial-synthetic", "Cannot read or validate the synthetic trial"],
  ["--replay", "Usage: eval:discover"],
  ["--freeze", "Usage: eval:discover"],
])(
  "rejects invalid invocations of %s without exposing file details",
  (mode, message) => {
    const result = run(mode, "fictional-private-input", "outcomes", "--run");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.startsWith(message)).toBe(true);
    expect(result.stderr).not.toContain("fictional-private-input");
  },
  15000,
);

it("preserves the offline shortcut while rejecting extra simulation arguments", () => {
  const offline = run("--offline");
  expect(offline.status, offline.stderr).toBe(0);
  expect(run("--offline", "", "", "extra").stdout).toBe(offline.stdout);
  expect(run("--simulate", "", "", "extra").stderr).toMatch(/^Usage: eval:discover/);
}, 30000);

it("shows both confirmation inputs and limits optional summaries to explicit pairs", () => {
  const result = run();
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  const forms = result.stderr.trim().split(" | ");
  expect(forms).toContain(
    "--check-confirmation <development> <confirmation> <families> <challenger> <deployed-token-count> <challenger-token-count>",
  );
  expect(forms).toContain(
    "--confirm or --confirm-json <development> <confirmation> <families> <challenger> <capture-directory> (--actions <actions> or <legacy-labels>)",
  );
  expect(forms.filter((form) => form.includes("--summary"))).toEqual([
    "--paired or --paired-json <manifest> <labels> <incumbent> <receipt> <recording> <challenger> <receipt> <recording> [--summary <file>]",
  ]);
}, 15000);
