import { z } from "zod";
import { locksWrites } from "../../integrations/real-debrid/client";
import { deliveryOrigin, waitForTransfer } from "../../integrations/real-debrid/delivery";
import { check, failureSchema, RealDebridError } from "../../integrations/real-debrid/transport";
import { connectHosted, deliverHosted, findHosted, prepareHosted } from "./commands";
import type { Choice } from "./requests";
import type { PlaybackTarget } from "../../lib/cinema";

const failure = z.strictObject({ ok: z.literal(false), error: failureSchema });
const preparationReply = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    value: z
      .strictObject({ ready: z.boolean(), progress: z.number().min(0).max(100) })
      .refine((step) => !step.ready || step.progress === 100),
  }),
  failure,
]);
const deliveryReply = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    value: z.strictObject({
      bytes: z.int().positive(),
      cut: z.hash("sha256"),
      url: z.string().max(4096),
    }),
  }),
  failure,
]);

type Result<T> = { ok: true; value: T } | { ok: false; error: RealDebridError["code"] };

export async function remoteClient(headers: { "x-cinema-tab": string }, signal: AbortSignal) {
  const connected = await connectHosted({ headers, signal });
  if (!connected.ok) throw new RealDebridError(connected.error);
  const session = new AbortController();
  const timeout = setTimeout(disconnect, 7200000);
  let writing = false;
  let writesLocked = false;
  function disconnect() {
    clearTimeout(timeout);
    session.abort();
  }
  function read<T>(result: Result<T>) {
    if (result.ok) return result.value;
    if (result.error === "authorization") disconnect();
    throw new RealDebridError(result.error);
  }
  async function post<T>(request: () => Promise<Result<T>>, canAddTransfer = false) {
    let reply: Result<T>;
    try {
      reply = await request();
    } catch {
      // A lost or substituted response may hide a completed account write.
      throw new RealDebridError("reconcile");
    }
    // Only the initial preparation step can identify an addMagnet refusal.
    if (!reply.ok && !canAddTransfer && locksWrites(reply.error))
      throw new RealDebridError("reconcile");
    return read(reply);
  }
  async function prepare(choice: Choice, operation: AbortSignal, progress: (n: number) => void) {
    for (let step = 0; step < 40; step++) {
      if (step) await waitForTransfer(operation);
      check(operation);
      const state = await post(
        async () =>
          preparationReply.parse(await prepareHosted({ headers, signal: operation, data: choice })),
        step === 0,
      );
      check(operation);
      progress(state.progress);
      if (state.ready) return;
    }
    throw new RealDebridError("timeout");
  }
  async function issue(choice: Choice, operation: AbortSignal) {
    check(operation);
    return post(async () => {
      const reply = deliveryReply.parse(
        await deliverHosted({ headers, signal: operation, data: choice }),
      );
      if (reply.ok) deliveryOrigin(reply.value.url);
      return reply;
    });
  }
  async function write(
    request: AbortSignal,
    run: (operation: AbortSignal) => ReturnType<typeof issue>,
  ) {
    const operation = AbortSignal.any([session.signal, request]);
    check(operation);
    if (writesLocked) throw new RealDebridError("reconcile");
    if (writing) throw new RealDebridError("conflict");
    writing = true;
    try {
      return await run(operation);
    } catch (error) {
      if (error instanceof RealDebridError && locksWrites(error.code)) writesLocked = true;
      throw error;
    } finally {
      writing = false;
    }
  }
  return {
    signal: session.signal,
    disconnect,
    async find(target: PlaybackTarget, operation: AbortSignal) {
      return read(await findHosted({ headers, signal: operation, data: target }));
    },
    issue(choice: Choice, request: AbortSignal) {
      return write(request, (operation) => issue(choice, operation));
    },
    prepareAndIssue(choice: Choice, request: AbortSignal, progress: (n: number) => void) {
      return write(request, async (operation) => {
        await prepare(choice, operation, progress);
        return issue(choice, operation);
      });
    },
  };
}
