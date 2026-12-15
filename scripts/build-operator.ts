// A Node-only entry point, independent of the web build and the source checkout.
import { build } from "vite";

await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: "scripts/capture-discover.ts",
    outDir: "dist/operator",
    target: "es2023",
    rolldownOptions: { output: { entryFileNames: "capture-discover.mjs" } },
  },
});
