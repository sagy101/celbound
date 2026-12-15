import type { RegisteredRouter } from "@tanstack/react-router";

// Revalidating a failed loader would silently retry it, including Discover's
// paid ranking path. Leave recovery to explicit Retry or a new chapter visit.
export async function refreshChapter(router: RegisteredRouter, options?: { sync: boolean }) {
  if (router.state.matches.some((match) => match.status === "error")) return;
  await router.invalidate(options);
}
