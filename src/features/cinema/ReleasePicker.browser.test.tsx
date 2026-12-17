import { useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import type { VideoCandidate } from "../../lib/cinema";
import "../../ui/tokens.css";
import "./source-sheet.css";
import { ReleasePicker } from "./ReleasePicker";

const options: VideoCandidate[] = ["1080p.mp4", "720P.webm", "mp4"].map((suffix, index) => ({
  filename: "Sky.Courier.S01E02.Private." + suffix,
  fileIndex: index,
  hash: "a".repeat(40),
  bytes: [1_250_000_000, 840_000_000, 526_000][index] ?? null,
  observedAt: null,
  seeders: null,
}));
const group = page.getByRole("group", { name: "Choose a release" });
const radios = page.getByRole("radio");
let cleanup: () => void;

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

function render(choices = options, initial = -1) {
  const host = document.createElement("dialog");
  host.className = "cinema-source";
  document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn();
  function Fixture() {
    const [selected, setSelected] = useState(initial);
    return (
      <ReleasePicker
        options={choices}
        selected={selected}
        onSelect={(index) => {
          select(index);
          setSelected(index);
        }}
      />
    );
  }
  root.render(<Fixture />);
  host.showModal();
  cleanup = () => {
    root.unmount();
    host.close();
    host.remove();
  };
  return { host, select };
}

it("labels three ready files without exposing filenames, hashes or invented tracks", async () => {
  const { host, select } = render();
  await expect.element(group).toBeVisible();
  expect(radios.all()).toHaveLength(3);
  await expect.element(radios.nth(0)).toHaveAccessibleName(/1080p.*MP4.*1.25 GB.*Ready/);
  await expect.element(radios.nth(1)).toHaveAccessibleName(/720p.*WebM.*840 MB.*Ready/);
  await expect.element(radios.nth(2)).toHaveAccessibleName(/Quality unknown.*MP4.*526 kB.*Ready/);
  expect(host.innerHTML).not.toMatch(/Sky|Private|a{40}|Japanese|English|Hebrew/i);
  await expect.element(group).toHaveAccessibleDescription("The player checks audio and subtitles.");
  for (const radio of radios.all()) await expect.element(radio).not.toBeChecked();
  expect(select).not.toHaveBeenCalled();
});

it("keeps conflicting quality tags and series name fragments out of the resolution", async () => {
  const choices = options.slice(0, 2).map((candidate, index) => ({
    ...candidate,
    filename: index ? "Series.S01E01.1080p.720p.webm" : "Series.1080p.S01E01.webm",
    bytes: 751,
  }));
  render(choices);
  await expect.element(group).toBeVisible();
  await expect.element(radios.nth(0)).toHaveAccessibleName(/01.*Quality unknown.*WebM.*751 B/);
  await expect.element(radios.nth(1)).toHaveAccessibleName(/02.*Quality unknown.*WebM.*751 B/);
});

it("allows one choice by keyboard, then changes it from the row without starting playback", async () => {
  const { select } = render(options.slice(0, 2));
  await expect.element(group).toBeVisible();
  await userEvent.tab();
  await expect.element(radios.nth(0)).toHaveFocus();
  await userEvent.keyboard(" {ArrowDown}");
  await expect.element(radios.nth(1)).toHaveFocus();
  await expect.element(radios.nth(1)).toBeChecked();
  await group.getByText("1080p").click();
  await expect.element(radios.nth(0)).toBeChecked();
  await expect.element(radios.nth(1)).not.toBeChecked();
  expect(select.mock.calls).toEqual([[0], [1], [0]]);
  expect(page.getByRole("button").all()).toHaveLength(0);
});

it.each([0, 1, 4])("omits a choice for %i candidates", async (count) => {
  const { host } = render([...options, ...options].slice(0, count));
  await new Promise(requestAnimationFrame);
  expect(host.childElementCount).toBe(0);
});

it.each(["reduce", "no-preference"])(
  "keeps the bookmark on the checked row with motion %s",
  async (motion) => {
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      const { host } = render(options, 0);
      await expect.element(radios.nth(0)).toBeChecked();
      await radios.nth(2).click();
      await expect.element(radios.nth(2)).toBeChecked();
      const bookmark = host.querySelector(".release-bookmark");
      expect(bookmark).toBeVisible();
      const animations = bookmark?.getAnimations() ?? [];
      expect(animations.length > 0).toBe(motion === "no-preference");
      if (motion === "reduce") expect(host.getAnimations({ subtree: true })).toHaveLength(0);
      await Promise.all(animations.map((animation) => animation.finished));
      const marker = bookmark?.getBoundingClientRect();
      const checked = radios.nth(2).element().getBoundingClientRect();
      expect(marker?.top).toBeLessThan(checked.top);
      expect(marker?.bottom).toBeGreaterThan(checked.bottom);
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("fits double text on a small screen and keeps all labels tappable", async () => {
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  const { host } = render();
  await expect.element(group).toBeVisible();
  await document.fonts.ready;
  expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
  for (const label of host.querySelectorAll("label")) {
    expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  await radios.nth(2).click();
  await expect.element(radios.nth(2)).toBeChecked();
});
