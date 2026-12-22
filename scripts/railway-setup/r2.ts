import { spawnSync } from "node:child_process";
import { z } from "zod";

// These fields enter both curl's stdin configuration and Litestream's YAML.
export const r2Schema = z.strictObject({
  R2_ENDPOINT: z
    .string()
    .regex(/^https:\/\/[a-f0-9]{32}\.(?:(?:eu|us|fedramp)\.)?r2\.cloudflarestorage\.com$/),
  R2_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  R2_ACCESS_KEY_ID: z.string().regex(/^[a-f0-9]{32}$/),
  R2_SECRET_ACCESS_KEY: z.string().regex(/^[a-f0-9]{64}$/),
});

export type R2Config = z.infer<typeof r2Schema>;

interface Prompts {
  ask: (message: string) => Promise<string>;
  secret: (message: string) => Promise<string>;
  log: (message: string) => void;
}

// Accept only a complete empty ListObjectsV2 response. Any unexpected fields,
// duplicate counts, non-empty prefixes or object data require manual inspection.
function emptyListing(xml: string, bucket: string) {
  const envelope =
    /^(?:<\?xml version="1\.0"(?: encoding="UTF-8")?\?>\s*)?<ListBucketResult(?: xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/")?>(.*)<\/ListBucketResult>$/s;
  const body = envelope.exec(xml.trim())?.[1];
  if (!body) return false;
  // Leave spaces so removing a nested field cannot manufacture a valid tag.
  let remaining = body.replace(/<Prefix\s*\/>|<Prefix><\/Prefix>/, " ");
  for (const field of [
    `<Name>${bucket}</Name>`,
    "<KeyCount>0</KeyCount>",
    "<MaxKeys>1</MaxKeys>",
    "<IsTruncated>false</IsTruncated>",
  ]) {
    if (!remaining.includes(field)) return false;
    remaining = remaining.replace(field, " ");
  }
  return remaining.trim() === "";
}

export function verifyEmptyR2(config: R2Config) {
  const result = r2Schema.safeParse(config);
  if (!result.success) {
    throw new Error(
      "R2 requires the Cloudflare HTTPS endpoint without a path, bucket name and both S3 keys. Check all four fields and retry.",
    );
  }
  const { R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = result.data;
  const listing = spawnSync(
    "curl",
    [
      "--disable",
      "--silent",
      "--max-time",
      "15",
      "--aws-sigv4",
      "aws:amz:auto:s3",
      "--header",
      "x-amz-content-sha256: UNSIGNED-PAYLOAD",
      "--write-out",
      "\\n%{response_code}",
      "--config",
      "-",
    ],
    {
      env: { PATH: process.env.PATH },
      input: `user = "${R2_ACCESS_KEY_ID}:${R2_SECRET_ACCESS_KEY}"\nurl = "${R2_ENDPOINT}/${R2_BUCKET}?list-type=2&max-keys=1"\n`,
      encoding: "utf8",
      timeout: 20_000,
      maxBuffer: 32_768,
    },
  );
  // Never surface curl output. It can contain object names and credential details.
  if (listing.status !== 0 || !listing.stdout.endsWith("\n200")) {
    throw new Error(
      "R2 listing failed. Check curl 7.75+ with AWS SigV4, connectivity, endpoint, bucket and key permissions. Retry setup or skip R2.",
    );
  }
  if (!emptyListing(listing.stdout.slice(0, -4), R2_BUCKET)) {
    throw new Error(
      "R2 could not confirm an empty bucket. Leave existing data untouched and retry with a new dedicated bucket.",
    );
  }
}

export async function setupR2(io: Prompts): Promise<R2Config | undefined> {
  io.log(
    "Optional Cloudflare R2 backups store a private copy of your database off-site. Storage and requests may cost extra. See https://developers.cloudflare.com/r2/pricing/",
  );
  const choice = (await io.ask("Set up R2 now? [y/N] ")).trim();
  if (/^(?:n|no)?$/i.test(choice)) {
    io.log("R2 skipped. No off-site backup configured. You can set up backups later.");
    return undefined;
  }
  if (!/^y(?:es)?$/i.test(choice))
    throw new Error("R2 setup stopped. Answer yes or no when you retry.");
  io.log(
    "1. In your Cloudflare dashboard, open R2 Object Storage. Create a private empty bucket for this installation alone. Keep public access off.",
  );
  io.log(
    "2. Under R2 Overview, manage API tokens. Choose Object Read & Write and restrict access to this bucket alone. Never enter an admin key, account-wide key or API token here.",
  );
  io.log(
    "3. Save the S3 keys privately now. Cloudflare shows the secret once. See https://developers.cloudflare.com/r2/api/tokens/",
  );
  io.log(
    "This computer will list up to one object with curl. A listing cannot verify privacy, scope or write access. Only the four R2 settings below will be passed to Railway for backups.",
  );
  const confirmed = await io.ask(
    "Confirm a dedicated private bucket and Object Read & Write key limited to it? [y/N] ",
  );
  if (!/^y(?:es)?$/i.test(confirmed.trim()))
    throw new Error("R2 setup stopped. Confirm bucket privacy and key scope before retrying.");
  const config = {
    R2_ENDPOINT: await io.secret("R2 HTTPS S3 endpoint without a bucket or trailing slash"),
    R2_BUCKET: await io.secret("R2 bucket name"),
    R2_ACCESS_KEY_ID: await io.secret("R2 S3 Access Key ID"),
    R2_SECRET_ACCESS_KEY: await io.secret("R2 S3 Secret Access Key"),
  };
  verifyEmptyR2(config);
  io.log(
    "R2 bucket is empty. Check replication and test an isolated restore after deployment before relying on this backup.",
  );
  return config;
}
