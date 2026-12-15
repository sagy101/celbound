import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);
const prefix = "$argon2id$v=19$m=65536,t=3,p=1$";
export const passphraseHashFormat =
  /^\$argon2id\$v=19\$m=65536,t=3,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

function digest(message: string, nonce: Buffer) {
  return derive("argon2id", {
    message,
    nonce,
    memory: 65536,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  });
}

function encode(input: Buffer) {
  return input.toString("base64").replace(/=+$/, "");
}

export async function hashPassphrase(passphrase: string) {
  const salt = randomBytes(16);
  return prefix + encode(salt) + "$" + encode(await digest(passphrase, salt));
}

export async function verifyPassphrase(passphrase: string, hash: string) {
  const match = passphraseHashFormat.exec(hash);
  if (!match?.[1] || !match[2]) throw new Error("Invalid owner passphrase hash");
  const candidate = await digest(passphrase, Buffer.from(match[1], "base64"));
  return timingSafeEqual(candidate, Buffer.from(match[2], "base64"));
}
