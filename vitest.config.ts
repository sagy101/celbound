import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Keep operator settings out of Vitest workers. Tests opt in with disposable fixtures.
delete process.env.REAL_DEBRID_API_TOKEN;
delete process.env.DISCOVER_MEASUREMENT;
delete process.env.DISCOVER_ARCHIVE_MEASUREMENT;
delete process.env.DISCOVER_PILOT_DIR;
delete process.env.DISCOVER_PILOT_FAMILIES;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["**/*.browser.test.tsx"],
          environment: "node",
        },
      },
      {
        plugins: [
          {
            name: "delay-recovery-font",
            configureServer(server) {
              // Hold this test's real font independently of Chromium Fetch interception
              // used by other tests. Release also works before the font GET arrives.
              const holds = new Map<string, Set<() => void>>();
              server.middlewares.use((request, response, next) => {
                if (!request.url?.includes("retry-font=")) {
                  next();
                  return;
                }
                const url = new URL(request.url, "http://localhost");
                const id = url.searchParams.get("retry-font");
                if (!id || (request.method !== "GET" && url.pathname !== "/font-gate")) {
                  next();
                  return;
                }
                const waiting = holds.get(id);
                if (request.method === "PUT") holds.set(id, new Set());
                else if (request.method === "DELETE") {
                  holds.delete(id);
                  waiting?.forEach((release) => {
                    release();
                  });
                } else {
                  if (waiting) waiting.add(next);
                  else next();
                  return;
                }
                response.writeHead(204).end();
              });
            },
          },
        ],
        // The router test replaces the generated tree. Eager transforms follow the
        // original tree to Start's virtual SSR imports before the mock is applied.
        server: { preTransformRequests: false },
        resolve: { dedupe: ["react", "react-dom", "three"] },
        optimizeDeps: {
          // The cold dependency scan runs separately from request transforms.
          exclude: ["@tanstack/react-start/server"],
          include: [
            "react",
            "react-dom/client",
            "react/jsx-runtime",
            "@tanstack/react-router",
            "motion",
            "motion/mini",
            "@react-three/fiber",
            "three",
          ],
        },
        test: {
          name: "interaction",
          include: ["src/**/*.browser.test.tsx"],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: "chromium" }],
            viewport: { width: 390, height: 844 },
          },
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // Only tests, stories and generated code are not ours to cover.
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.stories.tsx", "src/routeTree.gen.ts"],
      thresholds: {
        lines: 80,
        branches: 80,
        functions: 80,
        statements: 80,
        "src/domain/**": { lines: 90, branches: 90 },
      },
    },
  },
});
