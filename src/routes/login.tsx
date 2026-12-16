import { createFileRoute } from "@tanstack/react-router";
import { loginPage } from "../features/auth/login-page";
import { submitLogin } from "../features/auth/login";
import { hasSession } from "../features/auth/session";
import { readEnv } from "../lib/env";

export const Route = createFileRoute("/login")({
  server: {
    handlers: {
      GET: ({ request }) => loginPage(request),
      HEAD: ({ request }) =>
        new Response(null, {
          status: hasSession(request.headers.get("cookie"), readEnv().SESSION_SECRET) ? 204 : 401,
          headers: { "Cache-Control": "private, no-store" },
        }),
      POST: submitLogin,
    },
  },
});
