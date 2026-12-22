import { tmdbAvailability } from "../../integrations/tmdb/client";
import { createServerFn } from "@tanstack/react-start";
import { measurementStatus } from "../discover/measurement/status.server";
import { researchChange, type ResearchChange } from "../research/model";
import { changeResearch, researchStatus, pendingShortcutReview } from "../research/store.server";
import { preferencesSchema, type Preferences } from "./preferences";
import { getPreferences, setPreferences } from "./preferences.server";

export const readPreferences = createServerFn({ method: "GET" }).handler(() => ({
  ...getPreferences(),
  catalog: tmdbAvailability(),
}));

export const readMeasurementStatus = createServerFn({ method: "GET" }).handler(() =>
  measurementStatus(),
);

const save = createServerFn({ method: "POST" })
  .validator(preferencesSchema)
  .handler(({ data }) => setPreferences(data));

export function savePreferences(next: Preferences) {
  return save({ data: next });
}

export const readShortcutReview = createServerFn({ method: "GET" }).handler(() =>
  pendingShortcutReview(),
);

export const readResearchStatus = createServerFn({ method: "GET" }).handler(() => researchStatus());

const updateResearch = createServerFn({ method: "POST" })
  .validator(researchChange)
  .handler(({ data }) => changeResearch(data));

export function saveResearchChange(next: ResearchChange) {
  return updateResearch({ data: next });
}
