import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { showEdition } from "./show-edition.server";

export type { ShowEdition } from "./show-edition.server";

const edition = createServerFn({ method: "GET" })
  .validator(z.strictObject({ tmdbId: z.int().positive(), season: z.int().positive() }))
  .handler(({ data }) => showEdition(data.tmdbId, data.season));

export const readShowEdition = (tmdbId: number, season: number) =>
  edition({ data: { tmdbId, season } });
