import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
export const config = {
  R2_ENDPOINT: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
  R2_BUCKET: "celbound-35",
  R2_ACCESS_KEY_ID: "ab".repeat(16),
  R2_SECRET_ACCESS_KEY: "cd".repeat(32),
};
export const empty = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
<Name>celbound-35</Name><Prefix/><KeyCount>0</KeyCount>
<MaxKeys>1</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>
200`;

export function fakeCurl(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "celbound-r2-"));
  const path = process.env.PATH ?? "";
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PATH = dir + ":" + path;
  writeFileSync(
    join(dir, "curl"),
    `#!/bin/sh
cd "${dir}" || exit 1
echo "$*" > argv
cat > stdin
cat stdin >&2
cat response
`,
    { mode: 0o700 },
  );
  return dir;
}
