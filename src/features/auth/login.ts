import { readEnv } from "../../lib/env";
import { verifyPassphrase } from "../../lib/passphrase";
import { reserveAttempt } from "./attempts";
import { loginPage } from "./login-page";
import { resetCookie } from "../settings/country-reset";
import { sessionCookie, sessionSeconds } from "./session";

async function readPassphrase(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    total += item.value.byteLength;
    if (total > 4096) {
      await reader.cancel();
      return null;
    }
    chunks.push(item.value);
  }
  const values = new URLSearchParams(Buffer.concat(chunks).toString()).getAll("passphrase");
  const passphrase = values[0];
  return values.length === 1 && passphrase && passphrase.length <= 256 ? passphrase : null;
}

export async function submitLogin({ request }: { request: Request }) {
  const passphrase = await readPassphrase(request);
  if (passphrase === null) return loginPage(request, "Enter your passphrase and try again.", 400);
  const attempt = reserveAttempt();
  if (attempt.retryAfter !== undefined) {
    return loginPage(
      request,
      "Too many attempts. Try again in " + String(Math.ceil(attempt.retryAfter / 60)) + " min.",
      429,
      { "Retry-After": String(attempt.retryAfter) },
    );
  }
  const config = readEnv();
  if (!(await verifyPassphrase(passphrase, config.APP_PASSPHRASE_HASH)))
    return loginPage(request, "Incorrect passphrase. Try again.", 401);
  attempt.succeeded();
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", sessionCookie(config.SESSION_SECRET));
  headers.append("Set-Cookie", resetCookie(sessionSeconds));
  return new Response(null, { status: 303, headers });
}
