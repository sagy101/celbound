import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { searchEdition } from "../show/show-edition.server";

const edition = createServerFn({ method: "GET" })
  .validator(z.int().positive())
  .handler(({ data }) => searchEdition(data));

export const readSearchEdition = (tmdbId: number) => edition({ data: tmdbId });
