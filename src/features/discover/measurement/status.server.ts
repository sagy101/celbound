export function measurementStatus() {
  const seasonal = process.env.DISCOVER_MEASUREMENT === "1";
  return { seasonal, archive: seasonal && process.env.DISCOVER_ARCHIVE_MEASUREMENT === "1" };
}
