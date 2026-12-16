// Build each Node-only entry separately so each file runs without shared chunks.
import { build } from "vite";

for (const [index, name] of ["capture-discover", "research"].entries()) {
  await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    ssr: { noExternal: true },
    build: {
      ssr: "scripts/" + name + ".ts",
      outDir: "dist/operator",
      emptyOutDir: index === 0,
      target: "es2023",
      rolldownOptions: { output: { codeSplitting: false, entryFileNames: name + ".mjs" } },
    },
  });
}
