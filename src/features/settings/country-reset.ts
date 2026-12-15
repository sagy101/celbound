// A constant flag carries no location, session ID or authentication authority.
// The server sets it even for a native login where device storage was unavailable.
const reset = "__Host-celbound-reset=1";
const scope = "Path=/; Secure; SameSite=Lax";

export function resetCookie(seconds: number) {
  return `${reset}; ${scope}; Max-Age=${String(seconds)}`;
}

export function resetDue() {
  return document.cookie.split("; ").includes(reset);
}

export function acknowledgeReset() {
  document.cookie = resetCookie(0);
}
