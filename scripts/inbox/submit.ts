import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { BodyTooLarge, readBody } from "./body.ts";
import type { createStore } from "./store.ts";

const receipt = z.uuidv4();
const statuses = { created: 201, duplicate: 200, conflict: 409, full: 503 };

export function createSubmit(
  save: ReturnType<typeof createStore>["save"],
  parseReport: (json: string) => "feedback" | "summary" | null,
  now = Date.now,
) {
  let resetAt = 0;
  let attempts = 0;
  return async (req: IncomingMessage, res: ServerResponse) => {
    // Readers may run on any origin. This endpoint never returns reports or accepts a session.
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method === "OPTIONS") {
      res
        .writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
        })
        .end();
      return;
    }
    if (req.method !== "POST") return res.writeHead(405).end();
    const time = now();
    if (time >= resetAt) {
      resetAt = time + 60_000;
      attempts = 0;
    }
    if (++attempts > 20)
      return res
        .writeHead(429, { "Retry-After": String(Math.ceil((resetAt - time) / 1000)) })
        .end();
    const id = receipt.safeParse(req.url?.slice("/v1/reports/".length)).data;
    if (!id) return res.writeHead(400).end();
    if (
      req.headers["content-type"]?.toLowerCase() !== "application/json" ||
      req.headers["content-encoding"]
    )
      return res.writeHead(415).end();
    let json: string;
    try {
      json = await readBody(req, 16 * 1024);
    } catch (error) {
      return res.writeHead(error instanceof BodyTooLarge ? 413 : 400).end();
    }
    if (!parseReport(json)) return res.writeHead(400).end();
    const status = statuses[save(id, json)];
    if (status >= 400) return res.writeHead(status).end();
    return res
      .writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify({ receipt: id }));
  };
}
