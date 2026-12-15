import { expect, type Page } from "@playwright/test";
import { z } from "zod";

export async function detectCountry(page: Page) {
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByRole("button", { name: "Refresh location" })).toBeVisible();
  const rows = await countryRows(page);
  expect(rows).toEqual([{ country: "JP", saved: expect.any(Number) }]);
  return rows;
}

export async function countryRows(page: Page) {
  const json = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open("celbound.device-country");
        req.onerror = () => {
          reject(req.error ?? new Error("Storage unavailable"));
        };
        req.onsuccess = () => {
          const db = req.result;
          const rows = db.transaction("country").objectStore("country").getAll();
          rows.onsuccess = () => {
            resolve(JSON.stringify(rows.result));
          };
          rows.onerror = () => {
            reject(rows.error ?? new Error("Storage read failed"));
          };
          db.close();
        };
      }),
  );
  return z
    .array(z.union([z.int(), z.strictObject({ country: z.string(), saved: z.int() })]))
    .parse(JSON.parse(json));
}
