import { definePlugin } from "nitro";
import { createLogger } from "../lib/logger";
import { getDatabase } from "./client";

export default definePlugin(() => {
  getDatabase();
  createLogger().info("Database ready");
});
