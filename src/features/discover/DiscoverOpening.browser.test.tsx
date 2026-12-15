import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverOpening } from "./DiscoverOpening";
import { Shell } from "../../ui/shell";
import "../../ui/tokens.css";

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

it.each([
  [320, 568],
  [390, 844],
  [720, 390],
  [1024, 768],
  [1440, 900],
])(
  "keeps the Discover wait readable and the issue controls clear at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    unmount = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverOpening />
      </Shell>,
    );
    const status = page.getByRole("status");
    await document.fonts.ready;
    const sheet = status.element();
    const caption = sheet.querySelector("p");
    const heading = sheet.querySelector("h2");
    if (!heading) throw Error("Missing heading");
    expect(heading.offsetHeight / parseFloat(getComputedStyle(heading).lineHeight)).toBeLessThan(
      2.1,
    );
    const nav = page.getByRole("navigation").element();
    const art = sheet.querySelector('[aria-hidden="true"]');
    if (!caption || !art) throw Error("Missing cover or status");
    expect(caption.textContent).toBe("Checking seasonal anime and upcoming releases.");
    expect(art.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(caption.getBoundingClientRect().bottom).toBeLessThan(
      width < 1024 ? nav.getBoundingClientRect().top : height,
    );
    expect(sheet.querySelector("a,button,canvas,video,iframe")).toBeNull();
    const search = page.getByRole("link", { name: "Search" }).element();
    const box = search.getBoundingClientRect();
    expect(
      search.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    ).toBe(true);
  },
);

it("turns only the printed pages, then settles and releases them on interruption", async () => {
  unmount = mount(<DiscoverOpening />);
  const status = page.getByRole("status").element();
  const heading = page.getByRole("heading").element();
  const position = () => {
    const { x, y, width, height } = heading.getBoundingClientRect();
    return { x, y, width, height };
  };
  const turns = status.getAnimations({ subtree: true });
  expect(turns.length).toBeGreaterThan(0);
  const before = position();
  for (const turn of turns) {
    const effect = turn.effect;
    if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof HTMLElement))
      throw Error("No turning leaf");
    expect(effect.target.closest('[aria-hidden="true"]')).not.toBeNull();
    const { endTime } = effect.getComputedTiming();
    if (typeof endTime !== "number") throw Error("Missing page duration");
    expect(endTime).toBeLessThanOrEqual(5000);
    turn.pause();
    turn.currentTime = 0;
    const start = getComputedStyle(effect.target).transform;
    turn.currentTime = endTime;
    expect(getComputedStyle(effect.target).transform).not.toBe(start);
    expect(position()).toEqual(before);
    turn.currentTime = endTime / 2;
  }
  unmount();
  unmount = undefined;
  expect(document.body.contains(status)).toBe(false);
  await expect.poll(() => turns.every((animation) => animation.playState === "idle")).toBe(true);
});

it.each([
  [320, 568],
  [390, 844],
  [568, 320],
  [720, 390],
  [1440, 900],
])(
  "shows a dated Library episode without obscuring navigation at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const title = "The Last Overnight Train to the City Beyond the Endless Sea";
    unmount = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverOpening spotlight={{ title, season: 2, episode: 125, date: "2027-01-02" }} />
      </Shell>,
    );
    const status = page.getByRole("status").element();
    await document.fonts.ready;
    expect(status.textContent).toContain("Library ·");
    expect(status.textContent).toContain(title);
    expect(status.textContent).toContain("S02E125");
    const when = status.querySelector("time");
    if (!when) throw Error("Missing air date");
    expect(when.dateTime).toBe("2027-01-02");
    expect(when.textContent).toContain("2 Jan 2027");
    expect(when.getAttribute("aria-label")).toBe("Airs 2 Jan 2027");
    expect(status.querySelector("a,button,canvas,video,iframe")).toBeNull();
    expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
    const nav = page.getByRole("navigation").element();
    const caption = page.getByText(title, { exact: true }).element();
    expect(caption.getBoundingClientRect().bottom).toBeLessThan(
      width < 1024 ? nav.getBoundingClientRect().top : height,
    );
  },
);

it.each([
  [320, 568],
  [390, 844],
  [568, 320],
  [640, 360],
  [720, 390],
  [844, 390],
  [1024, 520],
])(
  "shows the upcoming Library date and episode before the tabs at doubled text size at %i × %i",
  async (width, height) => {
    await page.viewport(width, height);
    const root = document.documentElement;
    const previous = root.style.fontSize;
    try {
      root.style.fontSize = "200%";
      unmount = mount(
        <Shell path="/discover" date="2026-12-14">
          <DiscoverOpening
            spotlight={{ title: "Night Train", season: 2, episode: 125, date: "2027-01-02" }}
          />
        </Shell>,
      );
      await document.fonts.ready;
      const status = page.getByRole("status").element();
      const stamp = status.querySelector("time")?.parentElement;
      if (!stamp) throw Error("Missing date");
      const edge =
        width < 1024 ? page.getByRole("navigation").element().getBoundingClientRect().top : height;
      const box = stamp.getBoundingClientRect();
      expect(stamp.textContent).toContain("S02E125");
      expect(stamp.scrollWidth).toBeLessThanOrEqual(stamp.clientWidth);
      expect(box.bottom).toBeLessThanOrEqual(edge);
      expect(
        page.getByText("Night Train").element().getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(edge);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    } finally {
      root.style.fontSize = previous;
    }
  },
);
