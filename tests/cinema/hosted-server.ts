import { chromium, devices, type Page } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:https";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import Database from "better-sqlite3";
import { testPassphrase } from "../e2e/app-fixture";

export const hosted = "https://celbound.example";
export const mismatch = "https://other.example";
const names = [hosted, mismatch].map((site) => new URL(site).hostname);

// Use real HTTPS so Chromium generates the request metadata and handles Secure cookies.
// Only this run's ephemeral key is trusted by this isolated browser.
async function withPhone(
  backend: string,
  dir: string,
  run: (page: Page) => Promise<void>,
  forwarding: "pinned" | "rewritten" | "stripped" = "pinned",
  responses?: string[],
) {
  const path = join(dir, "test-key.pem");
  const cert = execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      path,
      "-days",
      "1",
      "-subj",
      "/CN=celbound.example",
      "-addext",
      "subjectAltName=" + names.map((name) => "DNS:" + name).join(","),
    ],
    { timeout: 5000, stdio: ["ignore", "pipe", "pipe"] },
  );
  const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  const proxy = createServer({ cert, key: await readFile(path) }, (req, res) => {
    const host = req.headers.host;
    if (!host || !names.includes(host)) {
      res.writeHead(400).end();
      return;
    }
    const headers = { ...req.headers };
    delete headers.forwarded;
    if (forwarding !== "pinned") headers.host = new URL(backend).host;
    if (forwarding === "stripped") {
      delete headers["x-forwarded-host"];
      delete headers["x-forwarded-proto"];
    } else {
      headers["x-forwarded-proto"] = "https";
      headers["x-forwarded-host"] = host;
    }
    if (responses) headers["accept-encoding"] = "identity";
    const upstream = request(backend, { method: req.method, path: req.url, headers }, (reply) => {
      // Chromium discards response bodies across navigations. Record the actual
      // app replies here, before the phone receives them or dismisses the player.
      if (responses) {
        const chunks: Buffer[] = [];
        responses.push(JSON.stringify(reply.headers));
        reply.on("data", (chunk: Buffer) => chunks.push(chunk));
        reply.on("end", () => responses.push(Buffer.concat(chunks).toString()));
      }
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    upstream.on("error", (error) => {
      res.destroy(error);
    });
    req.pipe(upstream);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  try {
    const address = proxy.address();
    if (!address || typeof address === "string") throw Error("Missing HTTPS port");
    const rules = names.map((name) => "MAP " + name + " 127.0.0.1:" + String(address.port));
    const browser = await chromium.launch({
      args: [
        "--ignore-certificate-errors-spki-list=" + pin,
        "--host-resolver-rules=" + [...rules, "MAP * ~NOTFOUND"].join(", "),
        "--no-proxy-server",
        "--disable-background-networking",
      ],
    });
    try {
      const page = await browser.newPage({
        ...devices["Pixel 7"],
        baseURL: hosted,
        serviceWorkers: "block",
        reducedMotion: "reduce",
      });
      page.setDefaultTimeout(5000);
      await run(page);
    } finally {
      await browser.close();
    }
  } finally {
    proxy.close();
    proxy.closeAllConnections();
  }
}

function fixtureDirectory() {
  const parent = process.env.E2E_FIXTURE_DIR;
  if (
    !parent ||
    parent !== process.env.DATA_DIR ||
    !basename(parent).startsWith("tracktv-auth-test-")
  )
    throw Error("Requires an isolated Cinema browser test");
  return parent;
}

export async function withLoopbackProxy(
  forwarding: "rewritten" | "stripped",
  run: (page: Page) => Promise<void>,
) {
  const dir = await mkdtemp(join(fixtureDirectory(), "loopback-"));
  try {
    await withPhone("http://127.0.0.1:4194", dir, run, forwarding);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// The normal suite owns 4194 and its database. This independent process uses
// the same ephemeral login, offline provider preload and compiled app.
export async function withHostedServer(
  run: (page: Page, db: Database.Database) => Promise<void>,
  remote?: { responses: string[]; matroska?: boolean; prepare?: boolean | "refused" },
) {
  const preload = remote ? "./scripts/check-remote-cinema-e2e.ts" : "./scripts/check-cinema-e2e.ts";
  const passphrase = testPassphrase();
  const parent = fixtureDirectory();
  const dir = await mkdtemp(join(parent, "hosted-"));
  const server = spawn(process.execPath, ["--import", preload, ".output/server/index.mjs"], {
    env: {
      HOST: "127.0.0.1",
      PORT: "0",
      DATA_DIR: dir,
      E2E_FIXTURE_DIR: dir,
      ...(remote?.matroska ? { E2E_CINEMA_MKV: "1" } : {}),
      ...(remote?.prepare ? { E2E_CINEMA_PREPARE: "1" } : {}),
      ...(remote?.prepare === "refused" ? { E2E_CINEMA_REFUSE: "1" } : {}),
      E2E_OWNER_PASSPHRASE: passphrase,
      APP_PASSPHRASE_HASH: process.env.APP_PASSPHRASE_HASH,
      SESSION_SECRET: process.env.SESSION_SECRET,
    },
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 25000,
  });
  const closed = once(server, "close");
  try {
    for await (const line of createInterface({ input: server.stdout })) {
      const backend = /^➜ Listening on: (http:\/\/127\.0\.0\.1:\d+)\/$/.exec(line)?.[1];
      if (!backend) continue;
      const db = new Database(join(dir, "tracktv.sqlite"), { fileMustExist: true });
      try {
        await withPhone(backend, dir, (page) => run(page, db), "pinned", remote?.responses);
      } finally {
        db.close();
      }
      return;
    }
    throw Error("Hosted Cinema test server exited before listening.");
  } finally {
    server.kill();
    await closed;
    await rm(dir, { recursive: true, force: true });
  }
}
