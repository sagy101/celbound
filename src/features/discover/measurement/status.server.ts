import { interval } from "../../research/store.server";

export function measurementStatus(expected?: string | null) {
  const current = interval("seasonal");
  const seasonal = current !== null && (expected === undefined || expected === current);
  return { seasonal, archive: seasonal && interval("archive") === current };
}
