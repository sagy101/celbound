// Build each Node-only entry separately so each file runs without shared chunks.
import { build } from "vite";

const inbox = process.argv[2] === "inbox";
const entries = inbox ? ["server"] : ["capture-discover", "research"];
for (const [index, name] of entries.entries()) {
  await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    ssr: { noExternal: true },
    build: {
      ssr: (inbox ? "scripts/inbox/" : "scripts/") + name + ".ts",
      outDir: inbox ? "dist/inbox" : "dist/operator",
      emptyOutDir: index === 0,
      target: "es2023",
      rolldownOptions: { output: { codeSplitting: false, entryFileNames: name + ".mjs" } },
    },
  });
}
