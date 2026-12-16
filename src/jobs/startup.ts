import { definePlugin } from "nitro";
import { tmdbConfigured } from "../integrations/tmdb/client";
import { startResearchMaintenance } from "./research";
import { startMetadataRefresh } from "./scheduler";

export default definePlugin(({ hooks }) => {
  const stopResearch = startResearchMaintenance();
  hooks.hook("shutdown", () => {
    stopResearch();
  });
  if (!tmdbConfigured()) return;
  const stop = startMetadataRefresh();
  hooks.hook("shutdown", (context) => {
    context.waitUntil(stop());
  });
});
