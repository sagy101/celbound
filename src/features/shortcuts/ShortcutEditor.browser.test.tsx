import { useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import type { Shortcut } from "../../lib/shortcut";
import { inspectSite } from "./commands";
import { ShortcutEditor } from "./ShortcutEditor";
import "../../ui/tokens.css";
import "../settings/settings.css";

vi.mock("./commands", () => ({ inspectSite: vi.fn() }));
const check = vi.mocked(inspectSite);
const origin = "https://sky.example";
const initial: Shortcut = {
  id: "c45f07ad-8321-424b-bf25-1abaf456cf80",
  name: "Paper Sky",
  origin,
  mode: "title",
};
const other: Shortcut = {
  ...initial,
  id: "dee4bf94-9edf-4e2c-9b29-eaf5b179d01f",
  name: "Kite",
  origin: "https://kite.example",
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const website = page.getByRole("textbox", { name: "Website" });
const service = page.getByRole("textbox", { name: "Service name" });
const search = page.getByRole("textbox", { name: "Search URL" });
function render(items: Shortcut[] = []) {
  check.mockReset();
  const changes = vi.fn<(next: Shortcut[]) => void>();
  const editing = vi.fn<(open: boolean) => void>();
  function Host() {
    const [value, setValue] = useState(items);
    return (
      <div className="viewing-settings">
        <fieldset>
          <ShortcutEditor
            value={value}
            onChange={(next) => {
              changes(next);
              setValue(next);
            }}
            onEditing={editing}
            disabled={false}
          />
        </fieldset>
      </div>
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(<Host />);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  return { changes, editing };
}

it("checks only on demand, keeps a tested template and applies only the chosen fields", async () => {
  const { changes, editing } = render();
  const result = deferred<Awaited<ReturnType<typeof inspectSite>>>();
  check.mockReturnValue(result.promise);
  await button("Add service").click();
  expect(editing).toHaveBeenLastCalledWith(true);
  expect(website.element()).toHaveFocus();
  await website.fill(origin);
  expect(check).not.toHaveBeenCalled();
  await button("Check site").click();
  expect(check).toHaveBeenCalledWith(origin, false, expect.any(AbortSignal));
  expect(changes).not.toHaveBeenCalled();
  result.resolve({
    canAssist: false,
    status: "detected",
    name: "Sky",
    origin,
    search: origin + "/find?q={query}",
  });
  await expect.element(service).toHaveValue("Sky");
  await service.fill("Sky books");
  await page.getByRole("checkbox", { name: "Include season and episode in search terms" }).click();
  const preview = page.getByRole("link", { name: "Test search" });
  expect(preview.element().getAttribute("href")).toBe(origin + "/find?q=CelboundTest%20S01E02");
  expect(preview.element().getAttribute("rel")).toContain("noreferrer");
  await button("Apply shortcut").click();
  expect(editing).toHaveBeenLastCalledWith(false);
  expect(changes.mock.calls[0]?.[0][0]).toMatchObject({
    origin,
    name: "Sky books",
    mode: "episode",
    search: origin + "/find?q={query}",
  });
  expect(button("Edit Sky books").element()).toHaveFocus();
});
it("keeps cancelled work from replacing a later manual shortcut", async () => {
  const { changes } = render();
  const late = deferred<Awaited<ReturnType<typeof inspectSite>>>();
  check.mockReturnValue(late.promise);
  await button("Add service").click();
  await website.fill(origin);
  await button("Check site").click();
  await page.getByRole("button", { name: /cancel/i }).click();
  expect(check.mock.calls[0]?.[2].aborted).toBe(true);
  await website.fill(other.origin);
  await button("Set up manually").click();
  await service.fill("Kite");
  late.resolve({ canAssist: false, status: "manual", name: "Stale", origin });
  await button("Apply shortcut").click();
  expect(changes.mock.calls[0]?.[0][0]).toMatchObject({ origin: other.origin, name: "Kite" });
});
it("rejects credentials, duplicates and foreign samples without disclosing them", async () => {
  const { changes } = render([other]);
  await button("Add service").click();
  for (const url of ["https://reader@sky.example", other.origin]) {
    await website.fill(url);
    await button("Check site").click();
    await expect.element(page.getByRole("alert")).toBeVisible();
  }
  expect(check).not.toHaveBeenCalled();
  await website.fill(origin);
  await button("Set up manually").click();
  await service.fill("My shelf");
  await search.fill(other.origin + "/find?q=CelboundTest");
  await button("Apply shortcut").click();
  expect(changes).not.toHaveBeenCalled();
  await search.fill(origin + "/find?q=CelboundTest&tracking=discard");
  await button("Apply shortcut").click();
  expect(changes.mock.calls[0]?.[0][1]?.search).toBe(origin + "/find?q={query}");
});

it("keeps the order on cancel and restores a removed ticket in place", async () => {
  const { changes } = render([initial, other]);
  await button("Move Kite up").click();
  expect(changes).toHaveBeenLastCalledWith([other, initial]);
  await button("Edit Kite").click();
  await service.fill("Unsaved");
  await button("Cancel").click();
  expect(changes).toHaveBeenCalledTimes(1);
  await button("Edit Kite").click();
  await expect.element(service).toHaveValue("Kite");
  await button("Remove shortcut").click();
  expect(changes).toHaveBeenLastCalledWith([initial]);
  await button("Undo").click();
  expect(changes).toHaveBeenLastCalledWith([other, initial]);
  expect(button("Edit Kite").element()).toHaveFocus();
});
it("uses paid help only on request and keeps the edited name", async () => {
  const { changes } = render();
  check
    .mockResolvedValueOnce({ origin, name: "Sky", status: "manual", canAssist: true })
    .mockResolvedValueOnce({
      origin,
      name: "Sky",
      status: "assisted",
      canAssist: false,
      search: origin + "/find?q={query}",
    });
  await button("Add service").click();
  await website.fill(origin);
  await button("Check site").click();
  await service.fill("Blue");
  expect(check).toHaveBeenCalledTimes(1);
  await button("Try paid AI").click();
  expect(check).toHaveBeenLastCalledWith(origin, true, expect.any(AbortSignal));
  await button("Apply shortcut").click();
  expect(changes.mock.calls[0]?.[0][0]).toMatchObject({
    name: "Blue",
    search: origin + "/find?q={query}",
  });
});
it("accepts bare hostnames, retries a failed setup and saves a site-only fallback", async () => {
  const { changes } = render();
  check
    .mockRejectedValueOnce(new Error("No connection"))
    .mockResolvedValueOnce({ origin, name: "Sky", status: "unavailable", canAssist: false });
  await button("Add service").click();
  await website.fill("sky.example");
  await button("Check site").click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(check).toHaveBeenCalledWith(origin, false, expect.any(AbortSignal));
  await button("Check site").click();
  await expect.element(service).toHaveValue("Sky");
  expect(page.getByRole("button", { name: "Try paid AI" }).query()).toBeNull();
  await button("Apply shortcut").click();
  expect(changes.mock.calls[0]?.[0][0]).toMatchObject({ origin, name: "Sky", search: undefined });
});
it("rejects oversize icons and saves only a thumbnail of a local image", async () => {
  const { changes } = render([initial]);
  await button("Edit Paper Sky").click();
  function select(blob: Blob) {
    const input = document.querySelector<HTMLInputElement>('.shortcut-editor input[type="file"]');
    if (!input) throw new Error("No icon picker");
    const files = new DataTransfer();
    files.items.add(new File([blob], "sky.png", { type: "image/png" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  select(new Blob([new Uint8Array(1024 * 1024 + 1)]));
  await expect.element(page.getByRole("alert")).toBeVisible();
  const canvas = document.createElement("canvas");
  select(
    await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("No image"));
      });
    }),
  );
  await expect.element(button("Use letter")).toBeVisible();
  await button("Apply shortcut").click();
  const preview = new Image();
  preview.src = changes.mock.calls[0]?.[0][0]?.icon ?? "";
  await preview.decode();
  expect([preview.width, preview.height]).toEqual([48, 48]);
  expect(check).not.toHaveBeenCalled();
});
it("retains edits when returning from Change site and drops them for a different site", async () => {
  const { changes } = render([initial]);
  await button("Edit Paper Sky").click();
  await service.fill("Blue");
  await search.fill(origin + "/lookup?q=CelboundTest");
  await button("Change site").click();
  await button("Set up manually").click();
  expect(service.element()).toHaveValue("Blue");
  await button("Change site").click();
  await website.fill(other.origin);
  await button("Set up manually").click();
  expect(search.element()).toHaveValue("");
  await service.fill("New");
  await button("Apply shortcut").click();
  expect(changes.mock.calls[0]?.[0][0]).toMatchObject({
    id: initial.id,
    origin: other.origin,
    name: "New",
  });
});
