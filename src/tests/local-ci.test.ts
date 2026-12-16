import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "tracktv-gate-"));
  onTestFinished(() => {
    rmSync(cwd, { recursive: true, force: true });
  });
  const bin = join(cwd, ".local/bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(resolve("scripts"), join(cwd, "scripts"));
  // Record the actual commands without running any installs, tests or live clients.
  writeFileSync(
    join(bin, "mise"),
    `#!/bin/sh
case "$*" in
  "exec -- pnpm check"|"exec -- pnpm test:coverage")
    echo "$4" >> "$HOME/gates"
    env | grep '^LIVE_.*=1$' >> "$HOME/gates" || true ;;
  "exec -- node scripts/test-auth-config.ts --write-env "*)
    printf 'APP_PASSPHRASE_HASH=generated\\nSESSION_SECRET=generated\\n' > "$6"
    mkdir -p .output/server
    cp "$HOME/probe.mjs" .output/server/index.mjs ;;
  "which node") echo "$NODE" ;;
esac
`,
    { mode: 0o700 },
  );
  const env = {
    HOME: cwd,
    TMPDIR: cwd,
    NODE: process.execPath,
    PATH: dirname(process.execPath) + ":/usr/bin:/bin",
    LIVE_CLAUDE: "1",
    LIVE_TMDB: "1",
    LIVE_DISCOVER: "1",
    APP_PASSPHRASE_HASH: "parent",
    SESSION_SECRET: "parent",
    TMDB_API_TOKEN: "fixture",
    DISCOVER_MEASUREMENT: "1",
    NITRO_HOST: "fixture.invalid",
    NITRO_PORT: "9999",
    DATA_DIR: "parent",
  };
  return { cwd, env, timeout: 5000, encoding: "utf8" } as const;
}

function expectOffline(dir: string) {
  expect(readFileSync(join(dir, "gates"), "utf8")).toBe("check\ntest:coverage\n");
}

it.each(["absent", "file", "symlink"])(
  "keeps a failed CI log private when the worktree's sibling log is %s",
  (sibling) => {
    const config = fixture();
    const work = join(config.cwd, "work");
    const previous = work + ".log";
    const sentinel = join(config.cwd, "sentinel");
    writeFileSync(sentinel, "untouched");
    if (sibling === "file") copyFileSync(sentinel, previous);
    if (sibling === "symlink") symlinkSync(sentinel, previous);
    writeFileSync(
      join(config.cwd, ".local/bin/mise"),
      "#!/bin/sh\necho fixture-output\numask\nexit 1\n",
    );
    const child = spawnSync(
      "bash",
      [
        "-c",
        `
        umask 0000
        git() {
          case "$2" in --verify) echo 0000abc ;; --show-toplevel) pwd ;; esac
        }
        mktemp() {
          if [[ "$1" == -d ]]; then
            mkdir -m 700 "$TMPDIR/work" && echo "$TMPDIR/work"
          else
            command mktemp "$@"
          fi
        }
        source scripts/local-ci.sh
        `,
      ],
      config,
    );
    expect(child.status).toBe(1);
    expect(child.stderr).toContain("FAILED at 'mise trust'");
    const log = /\(log: (.+)\)/.exec(child.stdout)?.[1];
    if (!log) throw Error("Retained CI log path missing");
    expect.soft(statSync(log).mode & 0o777).toBe(0o600);
    expect(readFileSync(log, "utf8")).toContain("fixture-output\n0000\n");
    if (sibling !== "absent") expect(readFileSync(previous, "utf8")).toBe("untouched");
  },
);

it("keeps inherited live opt-ins out of both pre-push test runs", () => {
  const config = fixture();
  copyFileSync("lefthook.yml", join(config.cwd, "lefthook.yml"));
  execFileSync("git", ["init", "--quiet", "--template="], config);
  execFileSync(
    resolve("node_modules/.bin/lefthook"),
    ["run", "pre-push", "--force", "--no-auto-install", "--skip-lfs"],
    config,
  );
  expectOffline(config.cwd);
});

it("keeps local CI offline and runs the host smoke with only disposable settings", () => {
  const config = fixture();
  writeFileSync(
    join(config.cwd, "probe.mjs"),
    `
    import {writeFileSync} from "node:fs";
    const { APP_PASSPHRASE_HASH, SESSION_SECRET, NITRO_HOST, NITRO_PORT, TMDB_API_TOKEN,
      DISCOVER_MEASUREMENT, DATA_DIR, PORT, APP_VERSION } = process.env;
    writeFileSync("../host", JSON.stringify({
      APP_PASSPHRASE_HASH, SESSION_SECRET, NITRO_HOST, NITRO_PORT, TMDB_API_TOKEN,
      DISCOVER_MEASUREMENT, disposable: DATA_DIR === process.cwd() + "/data", PORT, APP_VERSION,
    }));
  `,
  );
  // Supply an empty disposable worktree and stop at the local health check.
  const child = spawnSync(
    "bash",
    [
      "-c",
      `
    git() {
      case "$2" in --verify) echo 0000abc ;; --show-toplevel) pwd ;; esac
    }
    curl() {
      test -f "$HOME/host" || return 1
      case "$*" in *"--noproxy *"*) echo "fixture complete" ;; *) echo "proxy enabled" ;; esac
    }
    source scripts/local-ci.sh
  `,
    ],
    config,
  );
  expect.soft(child.stderr).toContain("fixture complete");
  expect.soft(JSON.parse(readFileSync(join(config.cwd, "host"), "utf8"))).toEqual({
    APP_PASSPHRASE_HASH: "generated",
    SESSION_SECRET: "generated",
    NITRO_HOST: "127.0.0.1",
    disposable: true,
    PORT: "40000",
    APP_VERSION: "0000abc",
  });
  expectOffline(config.cwd);
});
