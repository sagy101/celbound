import { Cron } from "croner";
import { getDatabase } from "../db/client";
import { sweepResearch } from "../features/research/store.server";

export function startResearchMaintenance(db = getDatabase()) {
  function sweep() {
    try {
      sweepResearch(db);
    } catch {
      console.error("Research maintenance failed. Check private storage.");
    }
  }
  sweep();
  const job = new Cron("0 * * * *", { timezone: "UTC", unref: true }, sweep);
  return () => {
    job.stop();
  };
}
