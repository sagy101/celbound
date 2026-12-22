import { createServerFn } from "@tanstack/react-start";
import { checkUpdates } from "./check.server";
import { updateRequest } from "./releases";

export { readServerVersion } from "../../integrations/health";

export const checkForUpdates = createServerFn({ method: "POST" })
  .validator(updateRequest)
  .handler(({ data }) => checkUpdates(data));
