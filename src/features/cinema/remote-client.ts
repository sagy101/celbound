import { z } from "zod";
import { deliveryOrigin } from "../../integrations/real-debrid/delivery";
import { failureSchema, RealDebridError } from "../../integrations/real-debrid/transport";
import { connectHosted, deliverHosted, findHosted } from "./commands";
import type { Choice } from "./requests";
import type { PlaybackTarget } from "../../lib/cinema";

const deliveryReply = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    value: z.strictObject({
      bytes: z.int().positive(),
      cut: z.hash("sha256"),
      url: z.string().max(4096),
    }),
  }),
  z.strictObject({ ok: z.literal(false), error: failureSchema }),
]);

type Result<T> = { ok: true; value: T } | { ok: false; error: RealDebridError["code"] };

export async function remoteClient(headers: { "x-cinema-tab": string }, signal: AbortSignal) {
  const connected = await connectHosted({ headers, signal });
  if (!connected.ok) throw new RealDebridError(connected.error);
  const session = new AbortController();
  const timeout = setTimeout(disconnect, 7200000);
  function disconnect() {
    clearTimeout(timeout);
    session.abort();
  }
  function read<T>(result: Result<T>) {
    if (result.ok) return result.value;
    if (result.error === "authorization") disconnect();
    throw new RealDebridError(result.error);
  }
  return {
    signal: session.signal,
    disconnect,
    async find(target: PlaybackTarget, operation: AbortSignal) {
      return read(await findHosted({ headers, signal: operation, data: target }));
    },
    async issue(choice: Choice, operation: AbortSignal) {
      operation.throwIfAborted();
      const result = await deliverHosted({ headers, signal: operation, data: choice })
        .then((response) => {
          const reply = deliveryReply.parse(response);
          if (reply.ok) deliveryOrigin(reply.value.url);
          return reply;
        })
        .catch(() => {
          // A missing or substituted reply can still mean a charge.
          throw new RealDebridError("reconcile");
        });
      return read(result);
    },
  };
}
