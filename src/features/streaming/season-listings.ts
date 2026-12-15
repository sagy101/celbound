import { z } from "zod";
import { getSeasonWatchProviders } from "../../integrations/tmdb/client";
import { regionalListings } from "./listings";

export const seasonTarget = z.strictObject({ id: z.int().positive(), season: z.int().positive() });

export async function seasonListings({ id, season }: z.infer<typeof seasonTarget>) {
  return regionalListings(id, await getSeasonWatchProviders(id, season));
}
