import { expect, it } from "vitest";

it("starts ordinary Discover tests without inherited capture settings", () => {
  expect("DISCOVER_MEASUREMENT" in process.env).toBe(false);
  expect("DISCOVER_ARCHIVE_MEASUREMENT" in process.env).toBe(false);
  expect("DISCOVER_PILOT_DIR" in process.env).toBe(false);
  expect("DISCOVER_PILOT_FAMILIES" in process.env).toBe(false);
});
