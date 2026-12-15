import { cp } from "node:fs/promises";
import { join } from "node:path";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  // The React plugin must come after TanStack Start's.
  plugins: [
    tanstackStart(),
    nitro({
      plugins: ["./src/db/startup.ts", "./src/jobs/startup.ts"],
      hooks: {
        async compiled({ options }) {
          await cp(
            join(options.rootDir, "src/db/migrations"),
            join(options.output.serverDir, "migrations"),
            { recursive: true },
          );
        },
      },
    }),
    viteReact(),
  ],
});
