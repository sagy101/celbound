import { Cron } from "croner";
import { createLogger } from "../lib/logger";
import { runMetadataRefresh } from "./metadata-refresh";

async function run() {
  await runMetadataRefresh();
}

export function startMetadataRefresh(refresh = run) {
  const logger = createLogger();
  let pending: Promise<void> | null = null;
  async function runAndReport() {
    try {
      await refresh();
    } catch (error) {
      logger.error({ err: error }, "Metadata refresh failed");
    }
  }
  function tick() {
    pending ??= runAndReport().finally(() => {
      pending = null;
    });
    return pending;
  }
  const job = new Cron("0 * * * *", { timezone: "UTC", unref: true }, tick);
  void tick();
  return () => {
    job.stop();
    return pending ?? Promise.resolve();
  };
}
