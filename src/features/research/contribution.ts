import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { contributionPreview, reviewedContribution } from "./contribution.server";

const preview = z.strictObject({
  revision: z.int().nonnegative(),
  json: z.string().min(1).max(1024),
});

export const previewContribution = createServerFn({ method: "POST" }).handler(() =>
  contributionPreview(),
);

export const downloadContribution = createServerFn({ method: "POST" })
  .validator(preview)
  .handler(({ data }) => reviewedContribution(data));
