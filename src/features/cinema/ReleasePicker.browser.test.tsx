import { useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import type { TrackEvidence } from "./track-evidence";
import type { PlaybackPreferences, VideoCandidate } from "../../lib/cinema";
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

function render(
  choices = options,
  initial = -1,
  preferences: PlaybackPreferences = { audio: "ja", subtitles: "en" },
  evidence?: readonly (TrackEvidence | undefined)[],
) {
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
        preferences={preferences}
        evidence={evidence}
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

it("shows only numbered resolution and uncertain track icons before verification", async () => {
  const { host, select } = render();
  await expect.element(group).toBeVisible();
  expect(radios.all()).toHaveLength(3);
  await expect
    .element(radios.nth(0))
    .toHaveAccessibleName(/01.*1080p.*Japanese audio unverified.*English subtitles unverified/);
  await expect
    .element(radios.nth(1))
    .toHaveAccessibleName(/02.*720p.*Japanese audio unverified.*English subtitles unverified/);
  expect(host.innerText).not.toMatch(/Japanese|English|Ready|Quality|tracks|player|GB|MB|kB/i);
  expect(group.getByText("?", { exact: true }).all()).toHaveLength(6);
  expect(group.getByText("—", { exact: true }).all()).toHaveLength(1);
  expect(host.innerHTML).not.toMatch(/Sky|Private|a{40}|MP4|WebM/i);
  for (const radio of radios.all()) await expect.element(radio).not.toBeChecked();
  expect(select).not.toHaveBeenCalled();
});

it("separates verified tracks, missing evidence and confirmed loss for each release", async () => {
  render(options, -1, { audio: "ja", subtitles: "he" }, [
    { audio: ["ja"], subtitles: ["he"] },
    undefined,
    { audio: ["en"], subtitles: [], lost: { subtitles: ["he"] } },
  ]);
  await expect
    .element(radios.nth(0))
    .toHaveAccessibleName(/Japanese audio verified.*Hebrew subtitles verified/);
  await expect
    .element(radios.nth(1))
    .toHaveAccessibleName(/Japanese audio unverified.*Hebrew subtitles unverified/);
  await expect
    .element(radios.nth(2))
    .toHaveAccessibleName(/Japanese audio unverified.*Hebrew subtitles unavailable/);
  const states = ["verified", "unverified", "unavailable"].map((status) =>
    group.getByRole("img", { name: "Hebrew subtitles " + status }).element(),
  );
  const colors = states.map((stamp) => getComputedStyle(stamp).backgroundColor);
  expect(new Set(colors).size).toBe(3);
  expect(colors).not.toContain("rgba(0, 0, 0, 0)");
  expect(new Set(states.map((stamp) => stamp.innerHTML)).size).toBe(3);
  expect(group.element().textContent).not.toMatch(/Japanese|Hebrew|available|verified/);
});

it("keeps original audio uncertain and subtitles off even with exposed languages", async () => {
  render(options.slice(0, 2), -1, { audio: "original", subtitles: "off" }, [
    { audio: ["en", "ja"], subtitles: ["en"] },
  ]);
  await expect
    .element(radios.nth(0))
    .toHaveAccessibleName(/Original audio unverified.*Subtitles off/);
  await expect
    .element(radios.nth(1))
    .toHaveAccessibleName(/Original audio unverified.*Subtitles off/);
  for (const stamp of group.getByRole("img", { name: "Subtitles off" }).all()) {
    await expect.element(stamp).toHaveTextContent("/");
  }
});

it("keeps conflicting quality tags and series name fragments out of the resolution", async () => {
  const choices = options.slice(0, 2).map((candidate, index) => ({
    ...candidate,
    filename: index ? "Series.S01E01.1080p.720p.webm" : "Series.1080p.S01E01.webm",
    bytes: 751,
  }));
  render(choices);
  await expect.element(group).toBeVisible();
  expect(group.getByText("—", { exact: true }).all()).toHaveLength(2);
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
