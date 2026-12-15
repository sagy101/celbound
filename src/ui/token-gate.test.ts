import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("rejects literal feature colours and accepts their palette tokens", async () => {
  const root = await mkdtemp(join(tmpdir(), "press-tokens-"));
  try {
    const feature = join(root, "src/features/queue");
    await mkdir(feature, { recursive: true });
    const file = join(feature, "card.css");
    const check = () =>
      spawnSync(process.execPath, [join(process.cwd(), "scripts/check-tokens.ts")], {
        cwd: root,
        encoding: "utf8",
      });
    await writeFile(file, ".card { color: var(--pulp) }");
    expect(check().status).toBe(0);
    await writeFile(file, ".card { color: #e6dcc8 }");
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("card.css:1");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
