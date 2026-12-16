import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { serveCatalogMedia } from "../../../tests/catalog-media";
import { mount, series } from "./catalog-fixture";
import { ArtPrint } from "./ArtPrint";
import { ShowPage } from "./ShowPage";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const title = "A Last Train to the City Beyond the Hills";
const open = page.getByRole("button", { name: "View artwork for " + title });
const dialog = page.getByRole("dialog", { name: title + " artwork" });

it.each([
  [320, 568],
  [390, 844],
  [720, 390],
  [1440, 900],
])(
  "keeps the artwork and three print treatments separate from watching at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    await serveCatalogMedia();
    const change = vi.fn();
    cleanup = mount(
      <ShowPage
        show={series(title, { posterPath: "/cover.png", backdropPath: "/wide.png" })}
        today="2026-12-14"
        onChange={change}
      />,
    );
    await expect.element(open, { timeout: 500 }).toBeVisible();
    expect(document.querySelector(".show-print-poster img")?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w342/cover.png",
    );
    expect(document.querySelector(".show-backdrop img")?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w1280/wide.png",
    );
    await document.fonts.ready;
    const position = open.element().getBoundingClientRect().top;
    await open.click();
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().querySelector("img")?.getAttribute("src")).toBe(
      "https://image.tmdb.org/t/p/w780/cover.png",
    );
    const close = dialog.getByRole("button", { name: "Close" });
    await expect.element(close).toHaveFocus();
    const original = dialog.getByRole("radio", { name: "Colour" });
    const pulp = dialog.getByRole("radio", { name: "Pulp" });
    const screen = dialog.getByRole("radio", { name: "Screen" });
    await expect.element(original).toBeChecked();
    await pulp.click();
    await expect.element(pulp).toBeChecked();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(screen).toBeChecked();
    await document.fonts.ready;
    const panel = dialog.element();
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    for (const el of [close, original, pulp, screen]) {
      const rect = el.element().getBoundingClientRect();
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(height);
    }
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(open).toHaveFocus();
    expect(open.element().getBoundingClientRect().top).toBeCloseTo(position, 0);
    await open.click();
    await expect.element(original).toBeChecked();
    await close.click();
    expect(change).not.toHaveBeenCalled();
  },
);

it("keeps the printed initials without offering a missing cover", () => {
  cleanup = mount(<ShowPage show={series(title)} onChange={vi.fn()} />);
  expect(open.all()).toHaveLength(0);
});

it("presents the whole illustration and keeps it while changing inks", async () => {
  cleanup = mount(<ArtPrint title={title} src="/issue-cat.webp" />);
  await open.click();
  const art = dialog.getByRole("img", { name: title + " poster" });
  await expect.element(art).toBeVisible();
  expect(getComputedStyle(art.element()).objectFit).toBe("contain");
  const original = art.element();
  await dialog.getByRole("radio", { name: "Pulp" }).click();
  expect(art.element()).toBe(original);
  expect(getComputedStyle(original).filter).toContain("grayscale");
  await dialog.getByRole("radio", { name: "Colour" }).click();
  expect(getComputedStyle(original).filter).toBe("none");
});
it("distinguishes the selected ink in forced colors after focus leaves the radios", async () => {
  const browser = cdp();
  cleanup = mount(<ArtPrint title={title} src="/issue-cat.webp" />);
  try {
    await browser.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "forced-colors", value: "active" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    await open.click();
    const close = dialog.getByRole("button", { name: "Close" });
    const colour = dialog.getByRole("radio", { name: "Colour" });
    const pulp = dialog.getByRole("radio", { name: "Pulp" });
    function border(radio: typeof colour) {
      const label = radio.element().closest("label");
      if (!label) throw Error("Missing ink name");
      return getComputedStyle(label).borderTopStyle;
    }
    await expect.element(close).toHaveFocus();
    await expect.element(colour).toBeChecked();
    const selected = border(colour);
    const plain = border(pulp);
    await userEvent.keyboard("{Tab}{ArrowRight}{Shift>}{Tab}{/Shift}");
    await expect.element(close).toHaveFocus();
    await expect.element(pulp).toBeChecked();
    expect(border(pulp)).not.toBe(border(colour));
    expect(border(pulp)).toBe(selected);
    expect(border(colour)).toBe(plain);
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("offers a fresh attempt when the image is unavailable", async () => {
  cleanup = mount(<ArtPrint title={title} src="data:image/png;base64,AA==" />);
  await open.click();
  const retry = dialog.getByRole("button", { name: "Retry artwork" });
  await expect.element(retry).toBeVisible();
  expect(dialog.getByRole("img").all()).toHaveLength(0);
  const first = dialog.element().querySelector("img");
  await retry.click();
  await expect
    .element(dialog.getByRole("button", { name: "Close" }), { timeout: 500 })
    .toHaveFocus();
  await expect.element(retry).toBeVisible();
  expect(dialog.element().querySelector("img")).not.toBe(first);
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
});

it("accepts a second open immediately after a platform dismiss", async () => {
  cleanup = mount(<ArtPrint title={title} src="/issue-cat.webp" />);
  await open.click();
  const sheet = dialog.element();
  if (!(sheet instanceof HTMLDialogElement)) throw Error("Expected artwork dialog");
  sheet.requestClose();
  await Promise.resolve();
  const trigger = open.element();
  if (!(trigger instanceof HTMLButtonElement)) throw Error("Expected cover opener");
  trigger.click();
  await expect.element(dialog, { timeout: 500 }).toBeVisible();
});

it.each([
  [320, 568],
  [360, 800],
  [800, 360],
])(
  "keeps each ink name inside its own target at %i × %i with doubled text",
  async (width, height) => {
    await page.viewport(width, height);
    const style = document.documentElement.style;
    const initial = style.fontSize;
    style.fontSize = "200%";
    try {
      cleanup = mount(<ArtPrint title={title} src="/issue-cat.webp" />);
      await open.click();
      const sheet = dialog.element();
      await document.fonts.ready;
      await Promise.all(sheet.getAnimations().map((a) => a.finished));
      for (const name of ["Colour", "Pulp", "Screen"]) {
        const radio = dialog.getByRole("radio", { name }).element();
        const label = radio.closest("label");
        if (!label?.lastChild) throw Error("Missing ink name");
        const text = document.createRange();
        text.selectNodeContents(label.lastChild);
        const bounds = text.getBoundingClientRect();
        const box = label.getBoundingClientRect();
        expect(bounds.left, name).toBeGreaterThanOrEqual(box.left + label.clientLeft);
        expect(bounds.right, name).toBeLessThanOrEqual(
          box.left + label.clientLeft + label.clientWidth,
        );
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(
          radio,
        );
      }
      expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    } finally {
      style.fontSize = initial;
    }
  },
);
