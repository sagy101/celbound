import "./check-cinema-e2e.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { remoteFixture } from "./remote-cinema-fixture.ts";

const env = process.env;
if (env.PORT !== "0" || !env.E2E_FIXTURE_DIR || "REAL_DEBRID_API_TOKEN" in env)
  throw Error("Requires the disposable hosted Cinema server with no inherited credentials.");
env.REAL_DEBRID_API_TOKEN = remoteFixture.token;
const log = join(env.E2E_FIXTURE_DIR, remoteFixture.log);
writeFileSync(log, "", { flag: "wx" });

const torrent = { id: "remote", hash: "a".repeat(40), status: "downloaded" };
const filename = "Sky Courier 2024 S01E02.webm";
const file = { id: 1, path: "/" + filename, bytes: 751, selected: 1 };
const api = "https://api.real-debrid.com/rest/1.0/";
const offlineCatalog = globalThis.fetch;

function record(operation: string, response: Response) {
  appendFileSync(log, operation + "\n");
  return response;
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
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
    if (path === "torrents?limit=5000")
      return record("list", Response.json([torrent], { headers: { "X-Total-Count": "1" } }));
    if (path === "torrents/info/" + torrent.id)
      return record(
        "info",
        Response.json({ ...torrent, files: [file], links: [remoteFixture.link], progress: 100 }),
      );
  }
  if (request.method === "POST" && path === "unrestrict/link") {
    const form = new URLSearchParams(await request.text());
    if (form.size === 2 && form.get("remote") === "1" && form.get("link") === remoteFixture.link)
      return record(
        "unrestrict",
        Response.json({ filename, filesize: file.bytes, download: remoteFixture.download }),
      );
  }
  return record("unexpected request", new Response(null, { status: 400 }));
};
