import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { deferred } from "../../../tests/deferred";
import { mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import "../../../ui/tokens.css";

const title = "Night Train";
const clip = "https://www.youtube.com/watch?v=DemoVideo00";
const open = page.getByRole("button", { name: "Series trailer for " + title });
const sheet = page.getByRole("dialog", { name: title + " series trailer" });
const close = sheet.getByRole("button", { name: "Close", exact: true });
const play = sheet.getByRole("button", { name: "Play trailer" });
const link = sheet.getByRole("link", { name: "Watch on YouTube" });
let cleanup: () => void;
afterEach(() => {
  cleanup();
});

function render() {
  const read = vi.fn<(id: number) => Promise<string | null>>();
  const change = vi.fn();
  cleanup = mount(<ShowPage show={series(title)} onChange={change} readTrailer={read} />);
  expect(open.all()).toHaveLength(1);
  return { read, change };
}

it("keeps the trailer action distinct from a text link on hover and keyboard focus", async () => {
  render();
  await open.hover();
  expect(getComputedStyle(open.element()).textDecorationLine).not.toContain("underline");
  await userEvent.keyboard("{Tab}");
  open.element().focus();
  expect(getComputedStyle(open.element()).textDecorationLine).not.toContain("underline");
});

it.each([
  [360, 800],
  [800, 360],
  [1280, 800],
])("plays a tracked Show trailer only after Play at %i × %i", async (width, height) => {
  await page.viewport(width, height);
  const { read, change } = render();
  const response = deferred<string>();
  read.mockReturnValue(response.promise);
  expect(read).not.toHaveBeenCalled();
  expect(open.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(open.element().getAttribute("aria-haspopup")).toBe("dialog");
  open.element().focus();
  await userEvent.keyboard("{Enter>2/}");
  await expect.element(sheet.getByRole("status")).toHaveTextContent("Looking for a trailer…");
  await expect.element(close).toHaveFocus();
  expect(read).toHaveBeenCalledExactlyOnceWith(7);
  const browser = cdp();
  await browser.send("Fetch.enable", {
    patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
  });
  try {
    response.resolve(clip);
    await expect.element(sheet.getByText("Series trailer · TMDB")).toBeVisible();
    await expect.element(link).toHaveAttribute("href", clip);
    await expect.element(link).toHaveAttribute("rel", "noreferrer");
    expect(play.all()).toHaveLength(1);
    expect(document.querySelector("iframe")).toBeNull();
    await document.fonts.ready;
    await userEvent.tab();
    await expect.element(play).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const frame = () => document.querySelector("iframe");
    await expect.poll(() => frame()?.src, { timeout: 1200 }).toContain("/embed/DemoVideo00?");
    expect(frame()?.src).toContain("mute=1");
    const video = sheet.getByTitle(title + " trailer").element();
    const stop = sheet.getByRole("button", { name: "Close trailer" });
    for (const target of [video, stop.element(), link.element()]) {
      const bounds = target.getBoundingClientRect();
      expect(bounds.height).toBeGreaterThanOrEqual(target === video ? 200 : 44);
      for (const y of [bounds.top + 2, bounds.bottom - 2]) {
        expect(target.contains(document.elementFromPoint(bounds.x + bounds.width / 2, y))).toBe(
          true,
        );
      }
    }
    await userEvent.keyboard("{Escape}");
    await expect.element(open).toHaveFocus();
    expect(frame()).toBeNull();
    expect(change).not.toHaveBeenCalled();
  } finally {
    await browser.send("Fetch.disable");
  }
});

it("ignores a late tracked Show trailer after closing and keeps retry and missing states separate", async () => {
  const { read, change } = render();
  const late = deferred<string>();
  read
    .mockReturnValueOnce(late.promise)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue(null);
  await open.click();
  await close.click();
  await open.click();
  late.resolve(clip);
  await expect.element(sheet.getByRole("alert")).toBeVisible();
  await sheet.getByRole("button", { name: "Retry" }).click();
  await expect.element(sheet.getByText("No official series trailer found.")).toBeVisible();
  await expect.element(close).toHaveFocus();
  expect(play.all()).toHaveLength(0);
  expect(link.all()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
  expect(change).not.toHaveBeenCalled();
});

it("keeps the trailer lookup off a tracked Show without a catalog", () => {
  cleanup = mount(<ShowPage show={series(title)} onChange={vi.fn()} />);
  expect(open.all()).toHaveLength(0);
});

it("keeps the external option reachable on a short tracked Show at double text", async () => {
  await page.viewport(360, 280);
  const { read } = render();
  read.mockResolvedValue(clip);
  const previous = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  try {
    await open.click();
    await expect.element(link).toBeVisible();
    await document.fonts.ready;
    const panel = sheet.element().getBoundingClientRect();
    expect(play.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(panel.bottom);
    await play.click();
    await expect
      .element(sheet.getByText("Open on YouTube for more room."), { timeout: 1000 })
      .toBeVisible();
    expect(document.querySelector("iframe")).toBeNull();
    const bounds = link.element().getBoundingClientRect();
    expect(bounds.top).toBeGreaterThanOrEqual(close.element().getBoundingClientRect().bottom);
    expect(bounds.bottom).toBeLessThanOrEqual(innerHeight);
    expect(sheet.element().scrollWidth).toBeLessThanOrEqual(sheet.element().clientWidth);
  } finally {
    document.documentElement.style.fontSize = previous;
  }
});
