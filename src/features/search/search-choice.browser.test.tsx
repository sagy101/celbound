import { invalidateDiscoverEditions } from "../discover/edition-cache";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount, series } from "../show/components/catalog-fixture";
import { SearchPage } from "./SearchPage";
import type { SearchChoice } from "./choice";
import "../../ui/tokens.css";

const local = { ...series("Bay Day"), searchGrant: "local", tmdbId: 5 };
const other = { ...series("Bay Night"), inLibrary: false, tmdbId: 6 };
const box = page.getByRole("searchbox");

function setup(consent = true) {
  const send = vi.fn<(data: SearchChoice) => Promise<void>>().mockResolvedValue(undefined);
  const results = [
    { ...local, inLibrary: true, searchGrant: "duplicate" },
    consent ? { ...other, searchGrant: "remote" } : other,
  ];
  const cleanup = mount(
    <SearchPage
      shows={[local]}
      search={() => Promise.resolve(results)}
      preview={() => Promise.resolve([])}
      add={() => Promise.resolve()}
      onChoice={send}
    />,
  );
  onTestFinished(cleanup);
  return send;
}

it("sends only the deliberate guide choice, ignoring typing, programmatic and modified clicks", async () => {
  const send = setup();
  const prevent = (e: MouseEvent) => {
    e.preventDefault();
  };
  document.addEventListener("click", prevent);
  onTestFinished(() => {
    document.removeEventListener("click", prevent);
  });
  await box.fill("Bay");
  const link = page.getByRole("link", { name: /Bay Day/ });
  await expect.element(page.getByRole("link", { name: /Bay Night/ })).toBeVisible();
  link.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await link.click({ modifiers: ["Control"] });
  expect(send).not.toHaveBeenCalled();
  link.element().focus();
  await userEvent.keyboard("{Enter}");
  expect(send.mock.calls).toEqual([
    [{ tmdbId: 5, rank: 1, surface: "library", selection: "guide", grant: "local" }],
  ]);
});

it.each(["preview", "quick-add"] as const)(
  "reports merged rank on %s without blocking or retrying on failure",
  async (selection) => {
    const send = setup();
    send.mockRejectedValue(new Error("offline"));
    await box.fill("Bay");
    if (selection === "quick-add") {
      await page.getByRole("button", { name: /Add Bay Night/ }).click();
      await expect.element(page.getByRole("heading", { name: /Bay Night/ })).toBeVisible();
    } else {
      await page.getByRole("link", { name: /Bay Night/ }).click();
      await expect.element(page.getByRole("dialog", { name: /Bay Night/ })).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(box).toBeVisible();
    }
    expect(send.mock.calls).toEqual([
      [{ tmdbId: 6, rank: 2, surface: "catalog", selection, grant: "remote" }],
    ]);
  },
);

it("does not report an unsigned result", async () => {
  const send = setup(false);
  await box.fill("Bay");
  await page.getByRole("button", { name: /Add Bay Night/ }).click();
  await expect.element(page.getByRole("heading", { name: /Bay Night/ })).toBeVisible();
  expect(send).not.toHaveBeenCalled();
});

it("keeps a mounted Search usable without sending from stale results", async () => {
  const send = setup();
  await box.fill("Bay");
  await expect.element(page.getByRole("link", { name: /Bay Night/ })).toBeVisible();
  invalidateDiscoverEditions();
  await page.getByRole("button", { name: /Add Bay Night/ }).click();
  await expect.element(page.getByRole("heading", { name: /Bay Night/ })).toBeVisible();
  expect(send).not.toHaveBeenCalled();
});
