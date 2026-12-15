import { expect, test } from "@playwright/test";
import { sessionCookie } from "../../src/features/auth/session";
test("production returns 404 for the motion lab behind the owner session", async ({ request }) => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Missing ephemeral browser-test session secret");
  const anonymous = await request.get("/lab", { maxRedirects: 0 });
  expect(anonymous.headers().location).toBe("/login");
  const cookie = sessionCookie(secret).split(";")[0];
  if (!cookie) throw new Error("Missing test session cookie");
  const authenticated = await request.get("/lab", { maxRedirects: 0, headers: { Cookie: cookie } });
  expect(authenticated.status()).toBe(404);
  expect(await authenticated.text()).not.toContain("Interaction lab");
});
