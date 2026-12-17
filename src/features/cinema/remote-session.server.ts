import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import type { RealDebrid } from "../../integrations/real-debrid/client";
import { connectRemoteDebrid } from "../../integrations/real-debrid/remote.server";
import { check, RealDebridError } from "../../integrations/real-debrid/transport";
import { cinemaOriginAllowed } from "../../lib/cinema-enabled";

interface Session {
  binding: string;
  pending: AbortController;
  client?: RealDebrid;
}

// Keys are verified grant digests. Never share a client's write lock or
// reconciliation state across independent grants.
const sessions = new Map<string, Session>();
const capacity = 32;
const concurrent = 4;
let connecting = 0;

export function closeRemote(owner: string): void {
  const session = sessions.get(owner);
  if (!session) return;
  sessions.delete(owner);
  session.pending.abort();
  session.client?.disconnect();
}

function configuration() {
  const origin = process.env.CELBOUND_CINEMA_ORIGIN;
  const url = origin && URL.parse(origin);
  const token = process.env.REAL_DEBRID_API_TOKEN;
  const binding =
    url && cinemaOriginAllowed(url) && token
      ? createHash("sha256")
          .update(JSON.stringify([origin, token]))
          .digest("hex")
      : null;
  for (const [owner, session] of sessions) {
    if (session.binding !== binding) closeRemote(owner);
  }
  if (!binding || !token) throw new RealDebridError("unsupported");
  return { binding, token };
}

export async function connectRemote(owner: string, signal: AbortSignal): Promise<void> {
  check(signal);
  if (!/^[a-f0-9]{64}$/.test(owner)) throw new RealDebridError("authorization");
  const { token, binding } = configuration();
  if (sessions.has(owner) || sessions.size >= capacity || connecting >= concurrent)
    throw new RealDebridError("conflict");

  const session: Session = { binding, pending: new AbortController() };
  const operation = AbortSignal.any([signal, session.pending.signal]);
  const remove = () => {
    // A late response must not revoke the replacement after a disconnect.
    if (sessions.get(owner) === session) sessions.delete(owner);
  };
  sessions.set(owner, session);
  connecting++;
  try {
    session.client = await connectRemoteDebrid(token, operation);
    configuration();
    check(operation);
    check(session.client.signal);
    session.client.signal.addEventListener("abort", remove, { once: true });
  } catch (error) {
    remove();
    session.client?.disconnect();
    throw error instanceof RealDebridError ? error : new RealDebridError("unavailable");
  } finally {
    connecting--;
  }
}

export function getRemote(owner: string): RealDebrid {
  configuration();
  const client = sessions.get(owner)?.client;
  if (!client) throw new RealDebridError("authorization");
  return client;
}
