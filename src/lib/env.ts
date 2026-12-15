import { z } from "zod";
import { ConfigurationError } from "./errors.ts";

import { passphraseHashFormat } from "./passphrase.ts";

const environment = z.object({
  DATA_DIR: z.string().trim().min(1),
  APP_PASSPHRASE_HASH: z.string().regex(passphraseHashFormat),
  SESSION_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

export function readEnv(source: NodeJS.ProcessEnv = process.env) {
  const result = environment.safeParse(source);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new ConfigurationError(`Missing or invalid environment configuration: ${fields}`);
  }
  return result.data;
}
