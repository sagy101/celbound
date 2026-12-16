import { createHmac, timingSafeEqual } from "node:crypto";
import type { Payload } from "./events";
import { activePeriod, interval, record } from "./store.server";

const lifetime = 30 * 60 * 1000;

// Bind an in-app callback to the consent active at the originating read.
// No reusable interval identifier or signing key leaves the server.
function sign(period: string, purpose: string, issued: number) {
  const proof = createHmac("sha256", period)
    .update(JSON.stringify([issued, purpose]))
    .digest("hex");
  return String(issued) + "." + proof;
}

export function interactionGrant(purpose: string) {
  const period = activePeriod("interactions");
  if (!period) return null;
  const issued = Date.now();
  return { proof: sign(period.id, purpose, issued), activeForMs: issued - period.since };
}

export function issueInteractionGrants(expected: string | null) {
  if (!expected || interval("interactions") !== expected) return null;
  const issued = Date.now();
  return (purpose: string) => sign(expected, purpose, issued);
}

export function recordInteraction(grant: string, purpose: string, make: () => Payload) {
  const period = interval("interactions");
  if (!period) return;
  const issued = Number(grant.split(".", 1)[0]);
  const age = Date.now() - issued;
  if (!Number.isSafeInteger(issued) || age < 0 || age >= lifetime) return;
  const expected = Buffer.from(sign(period, purpose, issued));
  const supplied = Buffer.from(grant);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return;
  record("interactions", make, period);
}
