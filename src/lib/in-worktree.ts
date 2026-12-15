import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// Use the resolved destination, independent of where the operator started the CLI.
// Linked worktrees have a .git file. Source archives have no Git metadata,
// but a Docker build can still copy private inputs and receipts into a layer.
export function inWorktree(realDirectory: string) {
  for (let dir = realDirectory; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git")) || existsSync(join(dir, "Dockerfile"))) return true;
    if (dirname(dir) === dir) return false;
  }
}
