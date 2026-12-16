import { definePlugin } from "nitro";
import { tmdbConfigured } from "../integrations/tmdb/client";
import { startMetadataRefresh } from "./scheduler";

export default definePlugin(({ hooks }) => {
  if (!tmdbConfigured()) return;
  const stop = startMetadataRefresh();
  hooks.hook("shutdown", (context) => {
    context.waitUntil(stop());
  });
});
