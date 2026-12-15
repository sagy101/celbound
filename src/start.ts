import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { checkAccess } from "./features/auth/guard";
import { readEnv } from "./lib/env";

const auth = createMiddleware().server(({ request, handlerType, next }) => {
  setResponseHeader("Cache-Control", "private, no-store");
  return checkAccess(request, handlerType === "serverFn", readEnv().SESSION_SECRET) ?? next();
});
const csrf = createCsrfMiddleware({
  filter: ({ handlerType, request }) =>
    handlerType === "serverFn" || !["GET", "HEAD", "OPTIONS"].includes(request.method),
});

export const startInstance = createStart(() => ({
  requestMiddleware: [auth, csrf],
  serverFns: {
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (response.status === 401) window.location.replace("/login");
      return response;
    },
  },
}));
