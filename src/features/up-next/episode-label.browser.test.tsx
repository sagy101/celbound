import { beforeEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

function deferredSave() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const still = (width: number, height: number) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      String(width) +
      '" height="' +
      String(height) +
      '"><rect width="100%" height="100%" fill="teal"/></svg>',
  );

// Wide artwork starts with the expected default fit. Observe load from
// before mount so a decoded but unclassified image cannot pass the check.
const loaded = new WeakSet<HTMLImageElement>();
beforeEach(() => {
  function record(event: Event) {
    if (event.target instanceof HTMLImageElement) loaded.add(event.target);
  }
  document.addEventListener("load", record, true);
  return () => {
    document.removeEventListener("load", record, true);
  };
});

// Decoding can finish before the load handler chooses the frame. Measure
// only once the expected crop is visible, including on the successor still.
async function expectFit(image: HTMLImageElement, fit: "cover" | "contain") {
  await image.decode();
  await new Promise(requestAnimationFrame);
  await expect
    .poll(() => loaded.has(image) && getComputedStyle(image).objectFit, {
      interval: 5,
      timeout: 500,
    })
    .toBe(fit);
}

function labelFits(label: Element, button: Element) {
  const frame = button.parentElement?.getBoundingClientRect();
  if (!frame) throw Error("Missing art panel");
  const box = label.getBoundingClientRect();
  const target = button.getBoundingClientRect();
  expect(box.width).toBeGreaterThan(0);
  expect(box.top).toBeGreaterThanOrEqual(frame.top);
  expect(box.bottom).toBeLessThanOrEqual(frame.bottom - 4);
  expect(box.left).toBeGreaterThanOrEqual(frame.left);
  expect(box.right).toBeLessThanOrEqual(frame.right);
  // Include the 3 px paper outline around the Watch stamp.
  expect(
    box.right + 3 <= target.left || box.bottom + 3 <= target.top || box.top >= target.bottom + 3,
  ).toBe(true);
}

it.each([
  [360, 800, 1, 6],
  [360, 800, 12, 1094],
  [800, 360, 12, 1094],
  [640, 360, 12, 6],
  [640, 360, 12, 1094],
  [1440, 900, 12, 1094],
] as const)(
  "keeps the count and pending episode clear of Watch at %i × %i, season %i, episode %i with enlarged text",
  async (width, height, season, number) => {
    await page.viewport(width, height);
    const style = document.documentElement.style;
    const size = style.fontSize;
    style.fontSize = width === 640 ? "150%" : "200%";
    const hold = deferredSave();
    const feed = makeFeed(
      [
        series("Evening Station", { episodes: [episode(6), episode(7)] }),
        series("Orchard", { tmdbId: 8, episodes: [episode(8)] }),
      ],
      "2026-02-01",
      null,
    );
    const first = feed.queue[0];
    if (!first?.next) throw Error("Missing pair");
    for (const item of [first.current, first.next]) {
      item.season = season;
      item.episode = number + (item === first.next ? 1 : 0);
      item.watched = number - 1;
      item.total = number > 1000 ? 1200 : 12;
    }
    const tall = season === 12;
    first.current.stillUrl = tall ? still(440, 660) : still(960, 540);
    first.next.stillUrl = tall ? still(500, 500) : still(960, 540);
    const cleanup = mount(
      <Shell path="/" date="2026-02-01">
        <Home
          feed={feed}
          save={async () => {
            await hold.promise;
            return { undoToken: "saved", milestone: null };
          }}
          restore={() => Promise.resolve({ restored: 1, skipped: 0 })}
        />
      </Shell>,
    );
    try {
      await document.fonts.ready;
      const watch = page.getByRole("button", { name: /Mark Evening Station/ });
      const target = watch.element();
      const before = target.getBoundingClientRect();
      async function checkFrame(label: Element) {
        const img = target.parentElement?.querySelector("img");
        if (!img) throw Error("Missing episode illustration");
        await expectFit(img, tall ? "contain" : "cover");
        const box = img.getBoundingClientRect();
        if (tall) {
          expect(box.left).toBeGreaterThanOrEqual(label.getBoundingClientRect().right);
          expect(box.right).toBeLessThanOrEqual(before.left - 3);
          expect(box.width).toBeGreaterThan(width === 640 ? 48 : 65);
          const numberTag = target.closest("article")?.querySelector(".numeral");
          if (!numberTag) throw Error("Missing episode number");
          const numberBox = numberTag.getBoundingClientRect();
          if (numberBox.top < box.bottom && numberBox.bottom > box.top) {
            expect(numberBox.right).toBeLessThanOrEqual(box.left);
            expect(numberBox.bottom).toBeLessThanOrEqual(label.getBoundingClientRect().top);
          }
        } else {
          expect(box.width).toBe(target.parentElement?.getBoundingClientRect().width);
        }
      }
      const count = page
        .getByRole("article")
        .first()
        .getByText(new RegExp("S" + String(season) + " · .* watched"))
        .first();
      await checkFrame(count.element());
      labelFits(count.element(), target);
      await watch.click();
      const pending = page.getByText("Saving S" + String(season) + " · E" + String(number) + "…", {
        exact: true,
      });
      await expect.element(pending).toBeVisible();
      await checkFrame(pending.element());
      labelFits(pending.element(), target);
      if (count.query()?.checkVisibility({ visibilityProperty: true })) {
        const a = count.element().getBoundingClientRect();
        const b = pending.element().getBoundingClientRect();
        expect(a.bottom <= b.top || b.bottom <= a.top).toBe(true);
      }
      const pressed = target.getBoundingClientRect();
      expect(pressed.top + pressed.height / 2).toBeCloseTo(before.top + before.height / 2, 1);
      expect(pressed.left + pressed.width / 2).toBeCloseTo(before.left + before.width / 2, 1);
      hold.resolve();
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(count).toBeVisible();
    } finally {
      hold.resolve();
      cleanup();
      style.fontSize = size;
    }
  },
);

it.each(["portrait", "wide"])("keeps the label above a departing %s still", async (format) => {
  await page.viewport(360, 800);
  const feed = makeFeed(
    [series("The Rain", { episodes: [episode(2), episode(3)] })],
    "2026-02-01",
    null,
  );
  const first = feed.queue[0];
  if (!first?.next) throw Error("Missing episode pair");
  const tall = format === "portrait";
  first.current.stillUrl = tall ? still(440, 660) : still(960, 540);
  first.next.stillUrl = tall ? still(960, 540) : still(440, 660);
  const style = document.documentElement.style;
  const size = style.fontSize;
  style.fontSize = "200%";
  const hold = deferredSave();
  const cleanup = mount(
    <Home
      feed={feed}
      save={async () => {
        await hold.promise;
        return { undoToken: "save", milestone: null };
      }}
      restore={() => Promise.resolve({ restored: 1, skipped: 0 })}
    />,
  );
  try {
    const button = page.getByRole("button", { name: /Mark The Rain/ }).element();
    const original = button.parentElement?.querySelector("img");
    if (!original || !(button instanceof HTMLButtonElement)) throw Error("Missing print");
    await expectFit(original, tall ? "contain" : "cover");
    const bounds = original.getBoundingClientRect();
    const width = Math.min(bounds.width, (bounds.height * 2) / 3);
    button.click();
    const film = document.querySelector<HTMLElement>(".print-film");
    const effect = film?.getBoundingClientRect();
    if (!film || !effect) throw Error("Expected the print to lift from the page");
    if (tall) {
      expect(effect.width).toBeCloseTo(width, 1);
      expect(effect.height).toBeCloseTo(width * 1.5, 1);
      expect(effect.left + effect.width / 2).toBeCloseTo(bounds.left + bounds.width / 2, 1);
    }
    film.style.pointerEvents = "auto";
    const pending = page.getByText("Saving S1 · E2…", { exact: true });
    await expect.element(pending).toBeVisible();
    const next = button.parentElement?.querySelector(":scope > img");
    if (!(next instanceof HTMLImageElement)) throw Error("Missing successor");
    await expectFit(next, tall ? "cover" : "contain");
    const label = pending.element();
    label.style.pointerEvents = "auto";
    for (const animation of label.getAnimations()) animation.finish();
    const box = label.getBoundingClientRect();
    for (let y = box.top + 5; y < box.bottom - 3; y += 6) {
      expect(document.elementFromPoint(box.right - 8, y) === label).toBe(true);
    }
    expect(film.isConnected).toBe(true);
  } finally {
    style.fontSize = size;
    hold.resolve();
    cleanup();
  }
});
