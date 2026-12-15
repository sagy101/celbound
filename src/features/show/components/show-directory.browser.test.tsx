import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ViewingContext } from "../../settings/viewing";
import { market } from "../../streaming/viewing-fixture";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { WhereToWatch } from "../../streaming/WhereToWatch";
import { mount, series, episode } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

const name = "The Last Summer Train Beyond the Mountains";
const details = page.getByText("About", { exact: true });
const directory = page.getByRole("button", { name: "Where to watch " + name });
const progress = page.getByRole("progressbar", { name: "Show progress" });
const overview = "The last two trains meet at a forgotten station. ".repeat(5).trim();

function openShow(description: string, readTrailer?: () => Promise<null>) {
  const show = series(name, { overview: description, networks: [] });
  const load = vi.fn(() => Promise.resolve({}));
  cleanup = mount(
    <ViewingContext.Provider value={market}>
      <ShowPage
        show={show}
        readTrailer={readTrailer}
        today="2026-12-15"
        onChange={vi.fn()}
        streaming={<WhereToWatch id={show.tmdbId} title={name} load={load} />}
      />
    </ViewingContext.Provider>,
  );
  return load;
}

it("keeps the About chevron inside the ink border", async () => {
  await page.viewport(360, 800);
  openShow(overview, () => Promise.resolve(null));
  await document.fonts.ready;
  for (const open of [false, true]) {
    if (open) await details.click();
    const shot = new Image();
    shot.src = "data:image/png;base64," + (await details.screenshot({ save: false }));
    await shot.decode();
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("Missing test canvas");
    ctx.drawImage(shot, 1 - shot.width, 0);
    const edge = ctx.getImageData(0, 0, 1, shot.height).data;
    expect(edge.every((value, i) => value === edge[i % 4])).toBe(true);
  }
});

it.each([
  [360, 100],
  [360, 200],
  [1280, 100],
])(
  "keeps Trailer beside series actions and outside the title at %i px and %i percent text",
  async (width, size) => {
    await page.viewport(width, 800);
    document.documentElement.style.fontSize = String(size) + "%";
    const read = vi.fn(() => Promise.resolve(null));
    openShow(overview, read);
    await document.fonts.ready;
    const trailer = page.getByRole("button", { name: "Series trailer for " + name });
    const box = () => trailer.element().getBoundingClientRect();
    const where = directory.element().getBoundingClientRect();
    expect(box().top).toBeGreaterThanOrEqual(where.top - 1);
    expect(box().bottom).toBeLessThan(progress.element().getBoundingClientRect().top);
    expect(Math.min(box().width, box().height)).toBeGreaterThanOrEqual(44);
    if (size === 100) {
      expect(box().top).toBeCloseTo(where.top, 0);
      expect(box().right).toBeLessThan(width);
      expect(box().left).toBeGreaterThan(where.right);
      expect(box().height).toBeCloseTo(where.height, 0);
    } else expect(box().top).toBeGreaterThan(where.bottom);
    expect(
      page.getByText("Watching", { exact: true }).element().getBoundingClientRect().height,
    ).toBeLessThanOrEqual(1);
    if (size === 100) {
      const text = document.createRange();
      const label = details.element().lastChild;
      if (!label) throw new Error("Expected an About label");
      text.selectNodeContents(label);
      expect(text.getClientRects().length).toBe(1);
    }
    const before = box().top + window.scrollY;
    await details.click();
    await expect.element(page.getByText(overview)).toBeVisible();
    await userEvent.tab();
    await expect.element(directory).toHaveFocus();
    await userEvent.tab();
    await expect.element(trailer).toHaveFocus();
    const focused = getComputedStyle(trailer.element());
    expect(focused.outlineColor).toBe(focused.color);
    expect(focused.outlineStyle).not.toBe("none");
    expect(box().top + window.scrollY).toBeCloseTo(before, 0);
    expect(read).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("No official series trailer found.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(trailer).toHaveFocus();
  },
);

it.each([
  [360, 100],
  [390, 100],
  [360, 200],
  [1280, 100],
])(
  "groups both series controls above progress and opens a full synopsis at %i px and %i percent text",
  async (width, size) => {
    await page.viewport(width, 800);
    document.documentElement.style.fontSize = String(size) + "%";
    const load = openShow(overview);
    await document.fonts.ready;
    const where = directory.element().getBoundingClientRect();
    expect(where.bottom).toBeLessThan(progress.element().getBoundingClientRect().top);
    const about = details.element().getBoundingClientRect();
    expect(Math.min(about.height, where.height)).toBeGreaterThanOrEqual(44);
    if (size === 100) {
      expect(Math.abs(about.top - where.top)).toBeLessThan(2);
      expect(about.right).toBeLessThan(where.left);
      expect(about.height).toBeCloseTo(where.height, 0);
      const label = page.getByText("Where to watch", { exact: true }).element();
      expect(label.getBoundingClientRect().height).toBeLessThanOrEqual(
        Math.ceil(parseFloat(getComputedStyle(label).lineHeight)),
      );
    } else expect(about.bottom).toBeLessThan(where.top);
    expect(where.right).toBeLessThan(width);
    await details.click();
    const copy = page.getByText(overview);
    await expect.element(copy).toBeVisible();
    await expect
      .poll(
        () =>
          copy.element().getBoundingClientRect().bottom <=
          progress.element().getBoundingClientRect().top,
      )
      .toBe(true);
    const text = copy.element().getBoundingClientRect();
    expect(text.left - about.left).toBeLessThanOrEqual(16);
    expect(where.right - text.right).toBeLessThanOrEqual(16);
    expect(load).not.toHaveBeenCalled();
    await details.click();
    await userEvent.tab();
    await expect.element(directory).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog", { name })).toBeVisible();
    expect(load).toHaveBeenCalledExactlyOnceWith(7);
    await userEvent.keyboard("{Escape}");
    await expect.element(directory).toHaveFocus();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  },
);

it("uses the available width for viewing options when there is no synopsis or network", async () => {
  await page.viewport(360, 800);
  openShow("");
  await expect.element(details).not.toBeInTheDocument();
  const where = directory.element().getBoundingClientRect();
  const bar = page
    .getByText(/of 2 aired episodes watched/)
    .element()
    .getBoundingClientRect();
  expect(where.bottom).toBeLessThan(bar.top);
  expect(where.width).toBeCloseTo(bar.width, 0);
});

it("keeps Where to watch in view when tabbing during a long synopsis turn", async () => {
  await page.viewport(360, 800);
  document.documentElement.style.fontSize = "200%";
  openShow(overview.repeat(4));
  await document.fonts.ready;
  const about = details.element();
  about.focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.tab();
  await expect.element(directory).toHaveFocus();
  const running = about.parentElement?.getAnimations({ subtree: true }) ?? [];
  await Promise.allSettled(running.map((item) => item.finished));
  const bounds = directory.element().getBoundingClientRect();
  expect(bounds.bottom).toBeLessThanOrEqual(innerHeight);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
});

it("checks only the requested season and never promotes a series offer to an episode", async () => {
  const show = series(name);
  show.episodes.push(episode(9, { seasonNumber: 2, episodeNumber: 1 }));
  const link = "https://www.themoviedb.org/tv/7/watch?locale=US";
  const lookup = vi.fn(({ id, season }: { id: number; season: number }) => {
    const offer = { label: "Subscription", services: ["Night TV"] };
    return Promise.resolve(id === 7 && season === 1 ? { US: { link, offers: [offer] } } : {});
  });
  cleanup = mount(
    <ViewingContext.Provider value={{ ...market, loadSeason: lookup }}>
      <ShowPage
        show={show}
        today="2026-12-15"
        onChange={vi.fn()}
        seasonStreaming={(season, pin) => (
          <WhereToWatch
            id={show.tmdbId}
            title={name}
            season={season}
            onOpen={pin}
            load={() => Promise.resolve({})}
          />
        )}
      />
    </ViewingContext.Provider>,
  );
  const trigger = (n: number) =>
    page.getByRole("button", { name: "Where to watch " + name + " · Season " + String(n) });
  expect(lookup).not.toHaveBeenCalled();
  await trigger(1).click();
  const sheet = page.getByRole("dialog");
  await expect.element(sheet.getByText("Night TV")).toBeVisible();
  await expect.element(sheet.getByText(/Season listings/)).toBeVisible();
  await expect
    .element(sheet.getByRole("link", { name: "Open TMDB guide" }))
    .toHaveAttribute("href", link);
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger(1)).toHaveFocus();
  await page.getByRole("button", { name: /^Season 2 / }).click();
  await trigger(2).click();
  await expect.element(sheet.getByText(/No listings in your region/)).toBeVisible();
  expect(sheet.getByRole("link").all()).toHaveLength(0);
  expect(lookup.mock.calls).toEqual([[{ id: 7, season: 1 }], [{ id: 7, season: 2 }]]);
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: /^Specials / }).click();
  expect(page.getByRole("button", { name: /Where to watch/ }).all()).toHaveLength(0);
});

it("holds the opened directory on its original season after a remote watch", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  const lookup = vi.fn(() => Promise.resolve({}));
  function update(watched: boolean) {
    const show = series(name, {
      episodes: [episode(1, { watched }), episode(2, { seasonNumber: 2, episodeNumber: 1 })],
    });
    flushSync(() => {
      root.render(
        <ViewingContext.Provider value={market}>
          <ShowPage
            show={show}
            today="2026-12-15"
            onChange={vi.fn()}
            seasonStreaming={(season, pin) => (
              <WhereToWatch
                id={show.tmdbId}
                title={name}
                season={season}
                onOpen={pin}
                load={lookup}
              />
            )}
          />
        </ViewingContext.Provider>,
      );
    });
  }
  update(false);
  await page.getByRole("button", { name: /Where to watch .*Season 1/ }).click();
  await expect.element(page.getByText(/No listings/)).toBeVisible();
  update(true);
  await new Promise(requestAnimationFrame);
  expect(page.getByRole("dialog").element().textContent).toContain("Season 1");
  expect(lookup).toHaveBeenCalledTimes(1);
});
