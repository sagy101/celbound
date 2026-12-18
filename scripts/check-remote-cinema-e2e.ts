import "./check-cinema-e2e.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { remoteFixture, remoteRelease } from "./remote-cinema-fixture.ts";

const env = process.env;
if (env.PORT !== "0" || !env.E2E_FIXTURE_DIR || "REAL_DEBRID_API_TOKEN" in env)
  throw Error("Requires the disposable hosted Cinema server with no inherited credentials.");
env.REAL_DEBRID_API_TOKEN = remoteFixture.token;
const log = join(env.E2E_FIXTURE_DIR, remoteFixture.log);
writeFileSync(log, "", { flag: "wx" });

const { id, hash, filename, bytes, contentType } = remoteRelease(env.E2E_CINEMA_MKV === "1");
const torrent = { id, hash, status: "downloaded" };
const prepare = env.E2E_CINEMA_PREPARE === "1";
const file = { id: prepare ? 17 : 1, path: "/" + filename, bytes, selected: 1 };
let stage: "empty" | "waiting" | "downloading" | "ready" = prepare ? "empty" : "ready";
const api = "https://api.real-debrid.com/rest/1.0/";
const offlineCatalog = globalThis.fetch;

function record(operation: string, response: Response) {
  appendFileSync(log, operation + "\n");
  return response;
}

// No media body is available to the app. Only Chromium's range request can read it.
function deliveryHead(request: Request) {
  if (
    request.method !== "HEAD" ||
    request.redirect !== "manual" ||
    request.credentials !== "omit" ||
    request.referrerPolicy !== "no-referrer" ||
    request.body !== null ||
    [...request.headers].length !== 0
  )
    return record("unsafe media request", new Response(null, { status: 403 }));
  if (request.url === remoteFixture.intermediate)
    return record(
      "redirect HEAD",
      new Response(null, { status: 302, headers: { Location: remoteFixture.download } }),
    );
  return record(
    "final HEAD",
    new Response(null, {
      status: 200,
      headers: {
        "Content-Length": String(file.bytes),
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
      },
    }),
  );
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === remoteFixture.intermediate || request.url === remoteFixture.download)
    return deliveryHead(request);
  if (!request.url.startsWith(api)) {
    if (
      request.url.includes("real-debrid.com") ||
      request.headers.get("authorization")?.includes(remoteFixture.token)
    )
      return record("unexpected destination", new Response(null, { status: 403 }));
    return offlineCatalog(request);
  }
  if (request.headers.get("authorization") !== "Bearer " + remoteFixture.token)
    return record("invalid token", new Response(null, { status: 401 }));
  const path = request.url.slice(api.length);
  if (request.method === "GET") {
    if (path === "user") return record("user", Response.json({ type: "premium", premium: 7200 }));
    if (path === "torrents?limit=5000") {
      if (stage === "empty") return record("list", new Response(null, { status: 204 }));
      if (stage === "ready")
        return record("list", Response.json([torrent], { headers: { "X-Total-Count": "1" } }));
    }
    if (path === "torrents/info/" + torrent.id && stage !== "empty") {
      if (stage !== "ready") {
        const waiting = stage === "waiting";
        if (!waiting) stage = "ready";
        return record(
          "info",
          Response.json({
            id,
            hash,
            status: waiting ? "waiting_files_selection" : "downloading",
            files: [{ ...file, selected: waiting ? 0 : 1 }],
            links: [],
            progress: waiting ? 0 : 61,
          }),
        );
      }
      return record(
        "info",
        Response.json({ ...torrent, files: [file], links: [remoteFixture.link], progress: 100 }),
      );
    }
  }
  if (request.method === "POST") {
    const form = new URLSearchParams(await request.text());
    if (
      stage === "empty" &&
      path === "torrents/addMagnet" &&
      form.size === 1 &&
      form.get("magnet") === "magnet:?xt=urn:btih:" + hash
    ) {
      if (env.E2E_CINEMA_REFUSE === "1")
        return record(
          "refused add",
          Response.json({ error_code: 35, error: "sensitive placeholder" }, { status: 451 }),
        );
      stage = "waiting";
      return record("add", Response.json({ id }, { status: 201 }));
    }
    if (
      stage === "waiting" &&
      path === "torrents/selectFiles/" + id &&
      form.size === 1 &&
      form.get("files") === String(file.id)
    ) {
      stage = "downloading";
      return record("select", new Response(null, { status: 204 }));
    }
    if (
      stage === "ready" &&
      path === "unrestrict/link" &&
      form.size === 2 &&
      form.get("remote") === "1" &&
      form.get("link") === remoteFixture.link
    )
      return record(
        "unrestrict",
        Response.json({ filename, filesize: file.bytes, download: remoteFixture.intermediate }),
      );
  }
  return record("unexpected request", new Response(null, { status: 400 }));
};
