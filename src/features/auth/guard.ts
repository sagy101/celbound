import { hasSession } from "./session";

export function checkAccess(
  request: Request,
  serverFunction: boolean,
  secret: string,
): Response | undefined {
  const { pathname } = new URL(request.url);
  if (!serverFunction && (pathname === "/health" || pathname === "/login")) return;
  if (hasSession(request.headers.get("cookie"), secret)) return;
  return serverFunction || !["GET", "HEAD"].includes(request.method)
    ? new Response("Sign in required", { status: 401, headers: { "Cache-Control": "no-store" } })
    : new Response(null, {
        status: 303,
        headers: { Location: "/login", "Cache-Control": "no-store" },
      });
}
