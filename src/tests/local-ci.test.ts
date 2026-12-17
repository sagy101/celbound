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
if printenv REAL_DEBRID_API_TOKEN >/dev/null; then echo inherited-token >> "$HOME/gates"; fi
case "$*" in
  "exec -- pnpm check"|"exec -- pnpm test:coverage")
    echo "$4" >> "$HOME/gates"
    env | grep '^LIVE_.*=1$' >> "$HOME/gates" || true ;;
  "exec -- pnpm build"|"exec -- pnpm test:e2e"|"exec -- pnpm test:cinema")
    echo "$4" >> "$HOME/browser-gates"
    env | grep '^CELBOUND_CINEMA=' >> "$HOME/browser-gates" || true ;;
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
    CELBOUND_CINEMA: "1",
    REAL_DEBRID_API_TOKEN: "fixture",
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

function runHealthChecks(hostExit: 0 | 28, start = true) {
  const config = fixture();
  writeFileSync(
    join(config.cwd, "probe.mjs"),
    `
    import {writeFileSync} from "node:fs";
    import {createServer} from "node:net";
    const { APP_PASSPHRASE_HASH, SESSION_SECRET, NITRO_HOST, NITRO_PORT, TMDB_API_TOKEN,
      DISCOVER_MEASUREMENT, DATA_DIR, PORT, APP_VERSION } = process.env;
    if (!${String(start)}) process.exit(1);
    const server = createServer().listen(Number(PORT), NITRO_HOST, () => {
      const { port } = server.address();
      writeFileSync("../port", String(port));
      writeFileSync("../pid", String(process.pid));
      console.log("➜ Listening on: http://127.0.0.1:" + port + "/");
    });
    writeFileSync("../host", JSON.stringify({
      APP_PASSPHRASE_HASH, SESSION_SECRET, NITRO_HOST, NITRO_PORT, TMDB_API_TOKEN,
      DISCOVER_MEASUREMENT, disposable: DATA_DIR === process.cwd() + "/data", PORT, APP_VERSION,
    }));
  `,
  );
  // Stand in for both binaries, including when invoked through timeout.
  const bin = join(config.cwd, ".local/bin");
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh
case "$1" in
  build|logs|rm) ;;
  run) echo fixture ;;
  port) echo 127.0.0.1:40001 ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(bin, "curl"),
    `#!/bin/sh
case "$*" in
  *"--retry "*"http://127.0.0.1:40001/health")
    printf '%s\\n' "$@" > "$HOME/container-curl"
    exit 1 ;;
  *"http://127.0.0.1:"*"/health")
    echo attempt >> "$HOME/attempts"
    printf '%s\\n' "$@" > "$HOME/host-curl"
    printf '%s' '{"status":"ok","version":"0000abc"}'
    case "$*" in *"%{http_code}"*) printf ' 200' ;; esac
    exit "$HOST_EXIT" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  );
  const child = spawnSync(
    "bash",
    [
      "-c",
      `
    git() {
      case "$2" in --verify) echo 0000abc ;; --show-toplevel) pwd ;; esac
    }
    export PATH="$HOME/.local/bin:$PATH"
    if [[ "$HOST_EXIT" == 28 ]]; then
      sleep() {
        if [[ ! -e "$HOME/attempts" ]]; then command sleep 0.05; fi
      }
    fi
    source scripts/local-ci.sh
  `,
    ],
    { ...config, env: { ...config.env, HOST_EXIT: String(hostExit) } },
  );
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status).toBe(1);
  return { cwd: config.cwd, child };
}

it("never accepts a matching health response when the smoke server failed to bind", () => {
  const { cwd, child } = runHealthChecks(0, false);
  expect(child.stderr).toContain("FAILED /health smoke");
  expect(child.stdout).not.toContain("Docker build");
  expect(() => statSync(join(cwd, "host-curl"))).toThrow(/ENOENT/);
});

it("rejects a timed-out host transfer even when curl printed the expected body", () => {
  const { cwd, child } = runHealthChecks(28);
  expect(readFileSync(join(cwd, "attempts"), "utf8")).toBe("attempt\n".repeat(40));
  expect(child.stderr).toContain("FAILED /health smoke");
  expect(child.stdout).not.toContain("Docker build");
});

it("isolates the CI host environment and bounds both loopback health checks", () => {
  const { cwd, child } = runHealthChecks(0);
  expect(child.stderr).toContain("FAILED at 'Docker /health smoke'");
  for (const probe of ["host-curl", "container-curl"]) {
    const args = readFileSync(join(cwd, probe), "utf8");
    expect.soft(args, probe).toMatch(/^--disable\n/);
    expect.soft(args, probe).toContain("--noproxy\n*\n");
    expect.soft(args, probe).toContain("--max-time\n3\n");
  }
  const port = readFileSync(join(cwd, "port"), "utf8");
  expect(readFileSync(join(cwd, "host-curl"), "utf8")).toContain(
    "http://127.0.0.1:" + port + "/health",
  );
  expect(() => process.kill(Number(readFileSync(join(cwd, "pid"), "utf8")), 0)).toThrow(/ESRCH/);
  expect.soft(JSON.parse(readFileSync(join(cwd, "host"), "utf8"))).toEqual({
    APP_PASSPHRASE_HASH: "generated",
    SESSION_SECRET: "generated",
    NITRO_HOST: "127.0.0.1",
    disposable: true,
    PORT: "0",
    APP_VERSION: "0000abc",
  });
  expectOffline(cwd);
  expect(readFileSync(join(cwd, "browser-gates"), "utf8")).toBe("build\ntest:e2e\ntest:cinema\n");
});
