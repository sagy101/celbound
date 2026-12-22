import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { verifyPassphrase } from "../../src/lib/passphrase.ts";
import { readBody } from "./body.ts";
import type { createStore } from "./store.ts";

type Inbox = Pick<ReturnType<typeof createStore>, "list" | "remove">;
const cookie = "__Host-inbox";
const lifetime = 900;
const style = `
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{background:#17140f;color:#17140f;font:1rem/1.5 system-ui,sans-serif;margin:0;padding:clamp(.75rem,4vw,3rem)}
main{max-width:44rem;margin:auto;background:#f1eadb;padding:clamp(1rem,4vw,2rem);overflow-wrap:anywhere}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem}
h1{font-size:clamp(1.8rem,6vw,2.4rem);letter-spacing:-.035em;margin:0;font-weight:900}
header:after{content:"";width:100%;height:1rem;background:radial-gradient(circle,#17140f 1px,transparent 1.2px) 0 0/5px 5px,#ebcb5a;border-block:2px solid}
form{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem}
label{width:100%;margin-top:1rem;font-weight:700}
input,button,summary{min-height:44px;padding:.65rem;font:inherit}
input,button{border:2px solid #17140f;color:#17140f;background:#fff}
input{min-width:0;flex:1 1 13rem}
button,summary{cursor:pointer;font-weight:700}
button{background:#ebcb5a;border-radius:.35rem;box-shadow:2px 2px 0 #17140f}
button.danger{background:#982710;color:white}
summary{padding-inline:0}
details{border-top:2px solid}
details details{border:none;color:#982710}
time{display:block;font:1rem ui-monospace,monospace}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:1rem;background:#e6dcc8;border-left:4px solid;font:1rem/1.6 ui-monospace,monospace;unicode-bidi:plaintext}
:focus-visible{outline:3px solid #982710;outline-offset:4px}
[role=alert]{color:#982710;font-weight:700}
button:hover,summary:hover{text-decoration:underline}
button:active{box-shadow:none;transform:translate(2px,2px)}
@media(prefers-reduced-motion:no-preference){button{transition:transform .12s ease-out,box-shadow .12s ease-out}}
`;

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function page(res: ServerResponse, status: number, content: string) {
  // Preserve Origin on our own form POSTs. No referrer is sent to other sites.
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "same-origin",
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Celbound inbox</title><style>${style}</style><main><header><h1>Celbound inbox</h1>${content}</main></html>`);
}

function signIn(res: ServerResponse, status: 200 | 401 | 429) {
  const message =
    status === 401
      ? "Check your passphrase and try again."
      : "Please wait a minute before trying again.";
  page(
    res,
    status,
    `</header>
  ${status === 200 ? "" : `<p role="alert">${message}</p>`}
  <form method="post" action="/login">
  <label for="passphrase">Inbox passphrase</label>
  <input id="passphrase" name="passphrase" type="password" required autocomplete="current-password">
  <button>Sign in</button></form>`,
  );
}

function inbox(res: ServerResponse, store: Inbox) {
  const reports = store
    .list()
    .reverse()
    .map(({ id, json, received }) => {
      const at = new Date(received).toISOString();
      return `<details><summary>Report ${escape(id.slice(0, 8))}<time datetime="${at}">${at.slice(0, 16).replace("T", " ")} UTC</time></summary>
    <pre>${escape(JSON.stringify(JSON.parse(json), null, 2))}</pre>
    <p>Receipt <code>${escape(id)}</code></p>
    <details><summary>Delete report</summary>
    <form method="post" action="/delete"><input type="hidden" name="id" value="${escape(id)}">
    This permanently removes the report.<button class="danger">Delete permanently</button></form></details></details>`;
    });
  page(
    res,
    200,
    `<form method="post" action="/logout"><button>Sign out</button></form></header>
   <p>${reports.length === 0 ? "No reports yet. " : ""}Reports expire after 30 days.</p>${reports.join("")}`,
  );
}

function redirect(res: ServerResponse, value?: string) {
  if (value !== undefined)
    res.setHeader(
      "Set-Cookie",
      `${cookie}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${String(value ? lifetime : 0)}`,
    );
  res.writeHead(303, { Location: "/" }).end();
}

function single(form: URLSearchParams, name: string) {
  return form.size === 1 ? form.get(name) : null;
}

export function createOwner(origin: string, hash: string, store: Inbox) {
  const sessions = new Map<string, number>();
  let attempts: number[] = [];
  let busy = false;

  async function login(res: ServerResponse, form: URLSearchParams) {
    const phrase = single(form, "passphrase");
    if (!phrase) {
      signIn(res, 401);
      return;
    }
    attempts = attempts.filter((time) => time > Date.now() - 60_000);
    if (busy || attempts.length >= 5) {
      signIn(res, 429);
      return;
    }
    busy = true;
    attempts.push(Date.now());
    try {
      if (!(await verifyPassphrase(phrase, hash))) {
        signIn(res, 401);
        return;
      }
    } finally {
      busy = false;
    }
    const token = randomBytes(32).toString("hex");
    const oldest = sessions.keys().next();
    if (sessions.size >= 4 && !oldest.done) sessions.delete(oldest.value);
    sessions.set(token, Date.now() + lifetime * 1000);
    redirect(res, token);
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const path = req.url ?? "";
    const token =
      req.headers.cookie
        ?.split(/;\s*/)
        .find((v) => v.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) ?? "";
    const active = () => (sessions.get(token) ?? 0) > Date.now();
    if (req.method === "GET" && path === "/") {
      if (active()) inbox(res, store);
      else signIn(res, 200);
      return;
    }
    if (req.method !== "POST" || !["/login", "/logout", "/delete"].includes(path)) {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.origin !== origin || (path !== "/login" && !active())) {
      res.writeHead(403).end();
      return;
    }
    if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
      res.writeHead(415).end();
      return;
    }
    const form = new URLSearchParams(await readBody(req, 4096));
    if (path === "/login") return login(res, form);
    if (!active()) {
      res.writeHead(403).end();
      return;
    }
    if (path === "/logout") {
      sessions.delete(token);
      redirect(res, "");
      return;
    }
    const id = single(form, "id");
    if (!id) {
      res.writeHead(400).end();
      return;
    }
    store.remove(id);
    redirect(res);
  };
}
