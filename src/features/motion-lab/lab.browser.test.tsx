import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MotionLab } from "./MotionLab";
import "../../ui/tokens.css";
let cleanup: () => void;
function show() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => {
    root.render(<MotionLab />);
  });
  cleanup = () => {
    root.unmount();
    host.remove();
  };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it.each([390, 1440])(
  "prints a watched change immediately, advances, and undoes it at %i",
  async (width) => {
    await page.viewport(width, 844);
    show();
    await page.getByRole("button", { name: "Mark Apollo 8 season 1 episode 1 watched" }).click();
    await expect
      .element(page.getByRole("button", { name: "Mark Apollo 8 season 1 episode 2 watched" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect
      .element(page.getByRole("button", { name: "Mark Apollo 8 season 1 episode 1 watched" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Next show" }).click();
    await expect.element(page.getByText("2 / 2", { exact: true })).toBeVisible();
  },
);
it("switches studies and gives keyboard control over the card without changing watch state", async () => {
  show();
  await page.getByRole("button", { name: "Key visual", exact: true }).click();
  const card = page.getByRole("button", { name: "Tilt the Blue Marble cover" });
  await expect.element(card).toBeVisible();
  card.element().focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(card).toHaveFocus();
  await page.getByRole("button", { name: "Watch & undo" }).click();
  await expect
    .element(page.getByRole("button", { name: "Mark Apollo 8 season 1 episode 1 watched" }))
    .toBeVisible();
});
it("releases the real WebGL cover on context loss and keeps a complete display-only image after CORS rejection", async () => {
  show();
  await page.getByRole("button", { name: "Key visual", exact: true }).click();
  const card = page.getByRole("button", { name: "Tilt the Blue Marble cover" });
  const el = card.element();
  const poster = el.querySelector("img");
  expect(poster?.crossOrigin).toBe("anonymous");
  await expect
    .poll(() => el.querySelector("canvas")?.dataset.ready, { timeout: 12000 })
    .toBe("true");
  const gl = el.querySelector("canvas")?.getContext("webgl2");
  expect(gl).toBeTruthy();
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  await expect.poll(() => el.querySelector("canvas")).toBeNull();
  await expect.poll(() => poster && getComputedStyle(poster).visibility).toBe("visible");
  poster?.dispatchEvent(new Event("error"));
  await expect.poll(() => el.querySelector("img")?.crossOrigin).toBeNull();
  await expect.poll(() => el.querySelector("img")?.naturalWidth).toBeGreaterThan(0);
  await card.click();
  card.element().focus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(el.style.getPropertyValue("--key-y")).toMatch(/^-/);
  await userEvent.keyboard("{Home}{Enter}");
  expect(el.style.getPropertyValue("--key-y")).toBe("0rad");
});
it("under reduced motion marks and undoes immediately, keeping the cover static", async () => {
  const original = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q) =>
    original(q.includes("prefers-reduced-motion") ? "(min-width: 0px)" : q),
  );
  show();
  await page.getByRole("button", { name: /Mark Apollo 8 season 1 episode 1/ }).click();
  expect(document.querySelector(".print-film")).toBeNull();
  await expect.element(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Key visual", exact: true }).click();
  await expect.element(page.getByRole("img", { name: /Earth photographed/ })).toBeVisible();
  expect(page.getByRole("button", { name: /Tilt the Blue/ }).all()).toHaveLength(0);
  expect(document.querySelector("canvas")).toBeNull();
});
it("prints the original photograph, removes an interrupted print and resets a finished study", async () => {
  show();
  await page.getByRole("combobox", { name: "Print variant" }).selectOptions("proof");
  const image = document.querySelector(".card-art img");
  if (!(image instanceof HTMLImageElement)) throw new Error("Expected artwork");
  await image.decode();
  const originalSrc = image.getAttribute("src");
  const button = page.getByRole("button", { name: /Mark Apollo 8 season 1 episode 1/ });
  const mark = button.element();
  if (!(mark instanceof HTMLButtonElement)) throw new Error("Missing mark button");
  mark.click();
  expect(document.querySelector(".print-film img")?.getAttribute("src")).toBe(originalSrc);
  window.dispatchEvent(new Event("resize"));
  expect(document.querySelector(".print-film")).toBeNull();
  for (const name of [
    /Mark Apollo 8 season 1 episode 2/,
    /Mark Apollo 17 season 1 episode 1/,
    /Mark Apollo 17 season 1 episode 2/,
  ])
    await page.getByRole("button", { name }).click();
  await page.getByRole("button", { name: "Reset study" }).click();
  await expect.element(button).toBeVisible();
});

it("decodes a texture-ready still before marking and retries denied artwork for display", async () => {
  show();
  const art = document.querySelector(".card-art");
  const image = art?.querySelector("img");
  if (!art || !image) throw new Error("Expected a still");
  await image.decode();
  expect(image.crossOrigin).toBe("anonymous");
  image.dispatchEvent(new Event("error"));
  await expect.poll(() => art.querySelector("img")?.crossOrigin).toBeNull();
  await expect.poll(() => art.querySelector("img")?.naturalWidth).toBeGreaterThan(0);
});
