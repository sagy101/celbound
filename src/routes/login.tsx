import { createFileRoute } from "@tanstack/react-router";
import { loginPage } from "../features/auth/login-page";
import { submitLogin } from "../features/auth/login";

export const Route = createFileRoute("/login")({
  server: { handlers: { GET: () => loginPage(), POST: submitLogin } },
});
