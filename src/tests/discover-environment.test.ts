import { expect, it } from "vitest";
import { measurementStatus } from "../features/discover/measurement/status.server";

it("starts ordinary Discover tests without inherited capture settings", () => {
  expect(measurementStatus()).toEqual({ seasonal: false, archive: false });
  expect("DISCOVER_ARCHIVE_MEASUREMENT" in process.env).toBe(false);
  expect("DISCOVER_PILOT_DIR" in process.env).toBe(false);
  expect("DISCOVER_PILOT_FAMILIES" in process.env).toBe(false);
});
