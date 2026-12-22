import { expect, it } from "vitest";
import { emptyPreferences, preferencesSchema } from "./preferences";

it("accepts Automatic with or without private service choices", () => {
  expect(preferencesSchema.parse(emptyPreferences)).toEqual({
    country: null,
    services: [],
    revision: 0,
  });
  const automatic = { country: null, services: [19, 3], revision: 1 };
  expect(preferencesSchema.parse(automatic)).toEqual(automatic);
});

it.each([
  { country: "jp" },
  { country: "JPN" },
  { services: [0] },
  { services: [8, 8] },
  { services: [3.5] },
  { services: ["8"] },
  { autoLookup: "false" },
  { revision: -1 },
  { revision: Number.MAX_SAFE_INTEGER + 1 },
  { latitude: 35, longitude: 139 },
  { detectedCountry: "JP" },
])("rejects invalid or device-local fields %j", (fields) => {
  expect(preferencesSchema.safeParse({ ...emptyPreferences, ...fields }).success).toBe(false);
});
