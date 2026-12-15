import { renderToStaticMarkup } from "react-dom/server";
import masthead from "@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2?inline";
import body from "@fontsource/zen-kaku-gothic-new/files/zen-kaku-gothic-new-latin-500-normal.woff2?inline";
import bold from "@fontsource/zen-kaku-gothic-new/files/zen-kaku-gothic-new-latin-700-normal.woff2?inline";
import { readEnv } from "../../lib/env";
import { countryDatabase } from "../settings/country-database";
import { hasSession } from "./session";
import loginCss from "./login.css?inline";

function fontFace(family: string, weight: number, font: string) {
  return `@font-face { font-family: "${family}"; font-weight: ${String(weight)}; font-display: swap; src: url("${font}") format("woff2"); }`;
}
const fonts =
  fontFace("Dela Gothic One", 400, masthead) +
  fontFace("Zen Kaku Gothic New", 500, body) +
  fontFace("Zen Kaku Gothic New", 700, bold);

// The login document is served without the app bundle. Keep its normal form POST.
const submitFeedback = `
  const form = document.querySelector("form");
  const button = form.querySelector("button");
  const announcement = form.querySelector("[role=status]");
  // A held Enter can repeat after Stop re-enables the form.
  form.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.repeat) event.preventDefault();
  });
  form.addEventListener("submit", async event => {
    if (button.disabled) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    button.disabled = true;
    button.textContent = "Unlocking…";
    announcement.textContent = button.textContent;
    await clearDeviceLocation();
    form.submit();
  });
  const resetUnlock = () => {
    button.disabled = false;
    button.textContent = "Unlock";
    announcement.textContent = "";
  };
  window.addEventListener("pageshow", resetUnlock);
  // Stopping a native POST can leave this document in place without pageshow.
  window.navigation?.addEventListener("navigate", event => {
    if (event.formData && event.destination.url === form.action) {
      event.signal.addEventListener("abort", resetUnlock, { once: true });
    }
  });
`;

export function loginPage(
  request: Request,
  message?: string,
  status = 200,
  headers?: Record<string, string>,
) {
  const signedIn = hasSession(request.headers.get("cookie"), readEnv().SESSION_SECRET);
  // The HttpOnly cookie may have expired since this form opened. An explicit
  // Unlock starts over, including a voluntary renewal. A valid visit does not.
  const script = `
    const { clearCountrySession } = (${countryDatabase.toString()})();
    const clearDeviceLocation = () => clearCountrySession().catch(() => {
      console.warn("Device country cleanup failed.");
    });
    ${signedIn ? "" : "clearDeviceLocation();"}
    ${submitFeedback}
  `;
  const html = renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Unlock Celbound</title>
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" type="image/svg+xml" href="/celbound.svg" />
        <style>{fonts + loginCss}</style>
      </head>
      <body>
        <main>
          <h1>
            Cel<span>bound</span>
          </h1>
          <form method="post" action="/login">
            <label htmlFor="passphrase">Passphrase</label>
            <input
              type="password"
              id="passphrase"
              name="passphrase"
              autoFocus={status === 401}
              autoComplete="current-password"
              required
              maxLength={256}
              aria-invalid={status === 401 || undefined}
              aria-describedby={message ? "login-error" : undefined}
            />
            {message && (
              <p id="login-error" role="alert">
                {message}
              </p>
            )}
            <button type="submit">Unlock</button>
            <span className="login-announcement" role="status" />
          </form>
        </main>
        <script>{script}</script>
      </body>
    </html>,
  );
  return new Response("<!doctype html>" + html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
