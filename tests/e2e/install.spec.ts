import { test, expect } from "@playwright/test";
import { z } from "zod";

test("the install manifest opens the private home and all advertised icons decode", async ({
  page,
  request,
}) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.headers()["content-type"]).toContain("manifest");
  const manifest = z
    .object({
      name: z.literal("Celbound"),
      short_name: z.literal("Celbound"),
      id: z.literal("/"),
      start_url: z.literal("/"),
      display: z.literal("standalone"),
      icons: z.array(z.object({ src: z.string(), sizes: z.string() })),
    })
    .parse(await response.json());
  expect(manifest.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512"]);
  await page.goto("/login");
  await expect(page).toHaveTitle("Unlock Celbound");
  for (const icon of manifest.icons) {
    const size = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return String(img.naturalWidth) + "x" + String(img.naturalHeight);
    }, icon.src);
    expect(size).toBe(icon.sizes);
  }
});
