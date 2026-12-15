import { preview } from "vite";
await preview({
  configFile: false,
  build: { outDir: "storybook-static" },
  preview: { host: "127.0.0.1", port: 6177, strictPort: true },
});
