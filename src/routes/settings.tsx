import { createFileRoute } from "@tanstack/react-router";

// Direct visits use the same private sheet rendered by the signed-in shell.
export const Route = createFileRoute("/settings")({ component: () => null });
