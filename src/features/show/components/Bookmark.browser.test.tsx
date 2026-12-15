import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { episode, mount, series } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import { WhereToWatch } from "../../streaming/WhereToWatch";
import { Shell } from "../../../ui/shell";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});

const longSeason = Array.from({ length: 50 }, (_, i) =>
  episode(i + 1, { seasonNumber: 2, watched: i < 40 }),
);
const bookmark = page.getByRole("button", { name: "Jump to S02E41" });

it.each([
  [800, 360, 100],
  [360, 800, 200],
])(
  "tabs through the show header above the dock at %i × %i and %i% text",
  async (width, height, size) => {
    await page.viewport(width, height);
    const show = series("A Pocket Full of Rain", {
      episodes: [episode(1, { name: "When the River Wakes" })],
    });
    const streaming = (
      <WhereToWatch id={show.tmdbId} title={show.name} load={() => Promise.resolve({})} />
    );
    cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <ShowPage show={show} onChange={vi.fn()} today="2026-12-14" streaming={streaming} />
      </Shell>,
    );
    document.documentElement.style.fontSize = `${String(size)}%`;
    try {
      await document.fonts.ready;
      page.getByRole("link", { name: "Search" }).element().focus();
      const dock = page.getByRole("complementary").element();
      for (const target of [
        page.getByText("About", { exact: true }),
        page.getByRole("button", { name: /^Where to watch/ }),
        page.getByRole("button", { name: /^Next episode/ }),
        page.getByRole("button", { name: /^Jump to/ }),
      ]) {
        await userEvent.tab();
        const control = target.element();
        expect(document.activeElement).toBe(control);
        const rect = control.getBoundingClientRect();
        expect.soft(rect.top, control.textContent).toBeGreaterThanOrEqual(0);
        expect
          .soft(rect.bottom, control.textContent)
          .toBeLessThan(dock.getBoundingClientRect().top);
      }
    } finally {
      document.documentElement.style.removeProperty("font-size");
    }
  },
);

it.each([320, 390, 1440])(
  "jumps from Specials to the next episode without changing progress at %i",
  async (width) => {
    await page.viewport(width, 740);
    const change = vi.fn();
    const show = series("Summer Train", {
      episodes: [episode(99, { seasonNumber: 0 }), ...longSeason],
    });
    cleanup = mount(<ShowPage show={show} onChange={change} today="2026-12-13" />);
    await page.getByRole("button", { name: /^Specials / }).click();
    await expect.element(bookmark, { timeout: 500 }).toBeVisible();
    const box = bookmark.element().getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(width);
    bookmark.element().focus();
    await userEvent.keyboard("{Enter}");
    const title = page.getByRole("heading", { name: "Chapter 41", exact: true });
    await expect.element(title).toHaveFocus();
    const position = title.element().getBoundingClientRect();
    expect(position.top).toBeGreaterThan(0);
    expect(position.bottom).toBeLessThan(innerHeight - 80);
    await userEvent.keyboard("{Enter}");
    expect(change).not.toHaveBeenCalled();
    await bookmark.click();
    await expect.element(title).toHaveFocus();
  },
);

it("omits the bookmark when only unaired or special episodes remain", async () => {
  const show = series("Summer Train", {
    episodes: [episode(1, { seasonNumber: 0 }), episode(2, { airDate: "2099-03-20" })],
  });
  cleanup = mount(<ShowPage show={show} onChange={vi.fn()} today="2026-12-13" />);
  await expect.element(page.getByRole("button", { name: /Jump to/ })).not.toBeInTheDocument();
});

it.each([320, 390, 640, 720, 1024])(
  "keeps a four-digit bookmark and both watch actions readable with 200% text at %i",
  async (width) => {
    await page.viewport(width, 680);
    const show = series("Summer Train", {
      episodes: longSeason.map((item) => ({
        ...item,
        episodeNumber: 1000 + item.episodeNumber,
        name: "A Train Bound for Tomorrow",
      })),
    });
    cleanup = mount(<ShowPage show={show} onChange={vi.fn()} today="2026-12-13" />);
    document.documentElement.style.fontSize = "200%";
    try {
      await document.fonts.ready;
      await page.getByRole("button", { name: "Jump to S02E1041" }).click();
      const title = document.activeElement;
      if (!(title instanceof HTMLHeadingElement)) throw new Error("Expected episode title focus");
      const box = title.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(240);
      expect(box.top).toBeGreaterThan(0);
      expect(box.bottom).toBeLessThan(innerHeight - 88);
      for (const name of [
        "Mark S02E1041 watched",
        "Mark through… · Season 2",
        "Mark through S02E1041",
      ]) {
        if (name === "Mark through S02E1041") {
          await userEvent.keyboard("{Enter}");
          await page.getByRole("combobox", { name: "Last episode" }).selectOptions("S02E1041");
        }
        const action = page.getByRole("button", { name }).element();
        action.focus();
        action.scrollIntoView({ block: "center" });
        const rect = action.getBoundingClientRect();
        expect(rect.right).toBeLessThanOrEqual(width - 16);
        expect(rect.height).toBeGreaterThanOrEqual(44);
        expect(
          action.contains(
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
          ),
        ).toBe(true);
      }
    } finally {
      document.documentElement.style.removeProperty("font-size");
    }
  },
);

it("returns from a long guide to the season controls without changing the list or progress", async () => {
  await page.viewport(390, 844);
  const change = vi.fn();
  const show = series("Summer Train", {
    episodes: [episode(99, { seasonNumber: 0 }), ...longSeason],
  });
  cleanup = mount(<ShowPage show={show} onChange={change} today="2026-12-13" />);
  await bookmark.click();
  const controls = page.getByRole("button", { name: /Back to seasons.*Summer Train.*Season 2/ });
  const visible = controls.elements().find((button) => {
    const box = button.getBoundingClientRect();
    return box.top > 0 && box.bottom < innerHeight - 88;
  });
  if (!visible) throw new Error("No season return at the chapter break");
  expect(visible.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  visible.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("heading", { name: "Episode guide" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  const season = page.getByRole("button", { name: /^Season 2 / });
  await expect.element(season).toHaveAttribute("aria-expanded", "true");
  expect(season.element().getBoundingClientRect().bottom).toBeLessThan(innerHeight - 88);
  await page.getByRole("button", { name: /^Specials / }).click();
  expect(page.getByRole("button", { name: /Back to seasons/ }).elements()).toHaveLength(0);
  expect(change).not.toHaveBeenCalled();
});

it("keeps the final return distinct and exposes season controls above the dock at 200% text", async () => {
  await page.viewport(320, 680);
  const show = series("Summer Train", {
    episodes: [
      episode(99, { seasonNumber: 1, watched: true }),
      ...Array.from({ length: 61 }, (_, index) => episode(index + 1, { seasonNumber: 2 })),
      episode(100, { seasonNumber: 0 }),
    ],
  });
  cleanup = mount(
    <Shell path="/show/7" date="2026-12-13">
      <ShowPage show={show} onChange={vi.fn()} today="2026-12-13" />
    </Shell>,
  );
  document.documentElement.style.fontSize = "200%";
  try {
    await document.fonts.ready;
    const returns = page.getByRole("button", { name: /Back to seasons/ }).elements();
    const last = returns.at(-1);
    if (!last) throw new Error("No return at the final episode");
    last.focus();
    last.scrollIntoView({ block: "end" });
    const dock = page.getByRole("navigation").element().getBoundingClientRect();
    expect(last.getBoundingClientRect().bottom + 6).toBeLessThan(dock.top);
    await userEvent.keyboard("{Enter}");
    const specials = page.getByRole("button", { name: /^Specials / }).element();
    expect.soft(specials.getBoundingClientRect().bottom).toBeLessThan(innerHeight - 88);
    document.documentElement.style.removeProperty("font-size");
    await page.viewport(390, 844);
    last.scrollIntoView({ block: "center" });
    expect(returns.filter((button) => button.getBoundingClientRect().top > 0)).toHaveLength(1);
  } finally {
    document.documentElement.style.removeProperty("font-size");
  }
});

it.each(["no-preference", "reduce"])(
  "marks both landing titles and respects %s motion",
  async (motion) => {
    const show = series("Summer Train", { episodes: longSeason });
    cleanup = mount(<ShowPage show={show} onChange={vi.fn()} today="2026-12-13" />);
    const browser = cdp();
    await browser.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    try {
      function checkLanding(name: string) {
        const title = page.getByRole("heading", { name, exact: true }).element();
        expect(document.activeElement).toBe(title);
        expect.soft(parseFloat(getComputedStyle(title).outlineWidth)).toBeGreaterThanOrEqual(2);
        expect.soft(title.getAnimations({ subtree: true }).length > 0).toBe(motion !== "reduce");
      }
      await bookmark.click();
      checkLanding("Chapter 41");
      await page
        .getByRole("button", { name: /Back to seasons/ })
        .last()
        .click();
      checkLanding("Episode guide");
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);
