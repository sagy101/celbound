import { z } from "zod";
import { inboxOrigin } from "../lib/inbox-origin";

export function configuredInbox() {
  return inboxOrigin(z.string().safeParse(import.meta.env.VITE_FEEDBACK_ORIGIN).data);
}

interface Delivery {
  origin: string;
  id: string;
  json: string;
  signal: AbortSignal;
}

export async function sendReport({ origin, id, json, signal }: Delivery) {
  if (signal.aborted || configuredInbox() !== origin || !z.uuidv4().safeParse(id).success)
    return false;
  try {
    const response = await fetch(origin + "/v1/reports/" + id, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: json,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (response.status !== 200 && response.status !== 201) return false;
    return z.strictObject({ receipt: z.literal(id) }).safeParse(await response.json()).success;
  } catch (error) {
    if (error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError)
      return false;
    throw error;
  }
}
