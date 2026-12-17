import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { checkAccess } from "./features/auth/guard";
import { cinemaScreen } from "./features/cinema/screen.server";
import { clearCountryIfSignedOut } from "./features/settings/country-recheck";
import { readEnv } from "./lib/env";

const auth = createMiddleware().server(({ request, handlerType, next }) => {
  setResponseHeader("Cache-Control", "private, no-store");
  const denied = checkAccess(request, handlerType === "serverFn", readEnv().SESSION_SECRET);
  return cinemaScreen(request, denied) ?? denied ?? next();
});
const csrf = createCsrfMiddleware({
  filter: ({ handlerType, request }) =>
    handlerType === "serverFn" || !["GET", "HEAD", "OPTIONS"].includes(request.method),
});

// A 401 can arrive after a different tab has already signed back in.
// Recheck the HttpOnly session before clearing that tab's new detection.
async function signedBackIn() {
  try {
    const response = await fetch("/login", {
      method: "HEAD",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(750),
    });
    return response.status === 204;
  } catch {
    // If login is unreachable, still forget local data on the original rejection.
    return false;
  }
}

export const startInstance = createStart(() => ({
  requestMiddleware: [auth, csrf],
  serverFns: {
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (response.status === 401) {
        try {
          await clearCountryIfSignedOut(signedBackIn);
        } catch {
          console.warn("Device country cleanup failed.");
        }
        window.location.replace("/login");
      }
      return response;
    },
  },
}));
