import { definePlugin } from "nitro";
import { startMetadataRefresh } from "./scheduler";

export default definePlugin(({ hooks }) => {
  if (!process.env.TMDB_API_TOKEN?.trim()) return;
  const stop = startMetadataRefresh();
  hooks.hook("shutdown", (context) => {
    context.waitUntil(stop());
  });
});
