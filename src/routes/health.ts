import { createFileRoute } from "@tanstack/react-router";
import { getAppVersion } from "../lib/version";

export function getHealth(): Response {
  return Response.json({ status: "ok", version: getAppVersion() });
}

export const Route = createFileRoute("/health")({
  server: { handlers: { GET: getHealth } },
});
