import { createHmac, timingSafeEqual } from "node:crypto";

const name = "__Host-tracktv";
export const sessionSeconds = 90 * 24 * 3600;

function signature(expiry: string, secret: string) {
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update(name + "." + expiry)
    .digest("base64url");
}

export function sessionCookie(secret: string, now = Date.now()) {
  const expiry = String(Math.floor(now / 1000) + sessionSeconds);
  return (
    name +
    "=" +
    expiry +
    "." +
    signature(expiry, secret) +
    "; Path=/; Max-Age=" +
    String(sessionSeconds) +
    "; HttpOnly; Secure; SameSite=Lax"
  );
}

export function hasSession(cookies: string | null, secret: string, now = Date.now()) {
  const match = /(?:^|;\s*)__Host-tracktv=(\d{1,12})\.([A-Za-z0-9_-]{43})(?:;|$)/.exec(
    cookies ?? "",
  );
  const expiry = match?.[1];
  const mac = match?.[2];
  if (!expiry || !mac || Number(expiry) <= Math.floor(now / 1000)) return false;
  return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(expiry, secret)));
}
