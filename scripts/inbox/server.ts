import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isAbsolute, join } from "node:path";
import { parseReport } from "../../src/features/research/delivery-schema.ts";
import { inboxOrigin } from "../../src/lib/inbox-origin.ts";
import { passphraseHashFormat } from "../../src/lib/passphrase.ts";
import { BodyTooLarge } from "./body.ts";
import { createOwner } from "./owner.ts";
import { createStore } from "./store.ts";
import { createSubmit } from "./submit.ts";

const {
  INBOX_PASSPHRASE_HASH: hash,
  INBOX_DATA_DIR: dir,
  PORT = "3000",
  HOST = "0.0.0.0",
} = process.env;
const origin = inboxOrigin(process.env.INBOX_ORIGIN);
const port = Number(PORT);
if (
  !origin ||
  !hash ||
  !passphraseHashFormat.test(hash) ||
  !dir ||
  !isAbsolute(dir) ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535
)
  throw Error("Check inbox origin, passphrase hash, absolute data directory and port");

process.umask(0o077);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const store = createStore(join(dir, "inbox.sqlite"));
const owner = createOwner(origin, hash, store);
const submit = createSubmit((id, json) => store.save(id, json), parseReport);
const expiry = setInterval(store.purge, 60_000).unref();

async function respond(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
  );
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"ok"}');
    return;
  }
  const handle = req.url?.startsWith("/v1/reports/") ? submit : owner;
  try {
    await handle(req, res);
  } catch (error) {
    if (error instanceof BodyTooLarge) res.writeHead(413).end();
    else {
      console.error("Inbox request failed");
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  }
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
  void respond(req, res);
});
server.once("close", () => {
  clearInterval(expiry);
  store.close();
});
process.once("SIGTERM", () => server.close());
process.once("SIGINT", () => server.close());
server.listen(port, HOST);
