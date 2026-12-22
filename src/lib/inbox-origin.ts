import { z } from "zod";

const host = z.hostname().regex(/\.[a-z]{2,}$/);
const privateName = /\.(localhost|local|lan|internal|intranet|localdomain|home|arpa)$/;

export function inboxOrigin(value: string | undefined): string | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.origin !== value) return null;
  if (!host.safeParse(url.hostname).success || privateName.test(url.hostname)) return null;
  return value;
}
