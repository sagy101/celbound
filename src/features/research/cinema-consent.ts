// Keep the original strict control record readable during rollback. A separate
// notice version applies only to this randomly issued research period.
export const cinemaPrefix = "research/cinema/";
export const cinemaGrant = "SELECT 1 FROM kv WHERE key=? AND value='1'";

// Legacy sweepers delete unknown playback keys but keep their associated events.
export const cinemaSearchPrefix = "research/cinema-search-v1/";
export function cinemaSearchKey(id: string): string {
  return cinemaSearchPrefix + id;
}
