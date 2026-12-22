import { z } from "zod";

const health = z.object({ status: z.literal("ok"), version: z.string().min(1) });

// Old tabs can still call this stable route when the server function IDs change.
export async function readServerVersion() {
  const response = await fetch("/health", {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Server version unavailable");
  return health.parse(await response.json()).version;
}
