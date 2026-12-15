import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listAirings } from "./airings";

export const loadAirings = createServerFn({ method: "GET" })
  .validator(z.iso.date())
  .handler(({ data }) => listAirings(data));
