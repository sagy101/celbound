// Keep the original strict control record readable during rollback. A separate
// notice version applies only to this randomly issued research period.
export const cinemaPrefix = "research/cinema/";
export const cinemaGrant = "SELECT 1 FROM kv WHERE key=? AND value='1'";
