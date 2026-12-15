import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import type { SearchHit, WatchRange } from "../show/types";
import { SearchPage } from "./SearchPage";
import "../../ui/tokens.css";

const hit: SearchHit = {
  name: "Sky Lantern",
  tmdbId: 5,
  firstAirDate: null,
  posterPath: null,
  inLibrary: false,
};
const field = page.getByRole("searchbox");
const status = page.getByRole("status");
const alert = page.getByRole("alert");
const confirm = page.getByRole("button", { name: "Add to library" });
const episode = page.getByLabelText("Episode", { exact: true });
const season = page.getByLabelText("Season", { exact: true });
let unmount: () => void;
afterEach(() => {
  unmount();
});

function visible(element: Element) {
  const box = element.getBoundingClientRect();
  const mid = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  expect.soft(element.contains(mid), element.textContent).toBe(true);
  expect.soft(box.top).toBeGreaterThanOrEqual(0);
  expect
    .soft(box.bottom)
    .toBeLessThanOrEqual(page.getByRole("navigation").element().getBoundingClientRect().top);
}

it("keeps stalled catalogue feedback, recovery and the merged count by a sticky query above many local hits", async () => {
  await page.viewport(320, 568);
  let reject!: () => void;
  const lookup = new Promise<SearchHit[]>((_, fail) => {
    reject = () => {
      fail(new Error("offline"));
    };
  });
  const search = vi
    .fn<() => Promise<SearchHit[]>>()
    .mockReturnValueOnce(lookup)
    .mockResolvedValue([hit, { ...hit, tmdbId: 10 }]);
  unmount = mount(
    <Shell path="/search" date="2026-12-14">
      <SearchPage
        shows={Array.from({ length: 20 }, (_, i) => series("Sky " + String(i), { tmdbId: i + 10 }))}
        search={search}
        add={vi.fn()}
        preview={vi.fn()}
      />
    </Shell>,
  );
  await field.fill("Sky");
  await expect.element(status).toHaveTextContent("Searching TMDB…");
  visible(status.element());
  window.scrollTo(0, 650);
  await vi.waitFor(() => {
    expect(search).toHaveBeenCalledTimes(1);
  });
  visible(field.element());
  visible(status.element());
  reject();
  await expect
    .element(alert)
    .toHaveTextContent("Anime catalog search is unavailable. Retry search");
  const retry = page.getByRole("button", { name: "Retry search" });
  visible(retry.element());
  await retry.click();
  await expect.element(field).toHaveFocus();
  await expect.element(status).toHaveTextContent("Searching TMDB…");
  visible(status.element());
  await expect.element(status, { timeout: 900 }).toHaveTextContent("21 shows found");
  visible(status.element());
  expect(search).toHaveBeenCalledTimes(2);
});

async function openPicker() {
  await page.viewport(320, 568);
  let fail!: () => void;
  const request = new Promise<void>((_, reject) => {
    fail = () => {
      reject(new Error("offline"));
    };
  });
  const add = vi
    .fn<(id: number, range: WatchRange) => Promise<void>>()
    .mockReturnValueOnce(request)
    .mockResolvedValue(undefined);
  unmount = mount(
    <Shell path="/search" date="2026-12-14">
      <SearchPage
        shows={[]}
        search={() => Promise.resolve([hit])}
        add={add}
        preview={() =>
          Promise.resolve([
            { seasonNumber: 1, episodeCount: 5 },
            { seasonNumber: 2, episodeCount: 4 },
          ])
        }
      />
    </Shell>,
  );
  await field.fill("Sky");
  await page.getByRole("button", { name: "Add Sky Lantern" }).click();
  await page.getByLabelText("Through an episode").click();
  await episode.selectOptions("4");
  return { add, fail };
}

it("keeps Add clear of navigation through keyboard submit, rejection and retry", async () => {
  const { fail, add } = await openPicker();
  visible(confirm.element());
  episode.element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(confirm).toHaveFocus();
  const button = confirm.element();
  const top = button.getBoundingClientRect().top;
  visible(button);
  await userEvent.keyboard("{Enter}");
  await expect.element(status).toHaveTextContent("Adding to library…");
  visible(button);
  expect.soft(button.getBoundingClientRect().top).toBe(top);
  fail();
  await expect.element(alert).toHaveTextContent("Couldn’t add this show. Try adding it again.");
  await expect.element(confirm).toHaveFocus();
  visible(alert.element());
  visible(button);
  expect.soft(button.getBoundingClientRect().top).toBe(top);
  await userEvent.keyboard("{Enter}");
  expect(add.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [5, { kind: "episode", seasonNumber: 1, episodeNumber: 4 }]),
  );
});

it("explains a real episode reset and removes the cue on the next edit", async () => {
  await openPicker();
  await season.selectOptions("2");
  await expect.element(episode).toHaveValue("1");
  const notice = page.getByText("Episode reset to 1");
  await expect.element(notice, { timeout: 600 }).toBeVisible();
  visible(notice.element());
  expect(episode.element().getAnimations().length).toBeGreaterThan(0);
  expect(notice.element().closest('[aria-live="polite"],[role="status"]')).not.toBeNull();
  await season.selectOptions("1");
  expect(notice.all()).toHaveLength(0);
  await episode.selectOptions("2");
  await season.selectOptions("2");
  await expect.element(notice).toBeVisible();
  await episode.selectOptions("3");
  expect(notice.all()).toHaveLength(0);
});

it("keeps the selected episode and the reset notice still in reduced motion", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    await openPicker();
    await season.selectOptions("2");
    visible(page.getByText("Episode reset to 1").element());
    expect(page.getByRole("main").element().getAnimations({ subtree: true })).toHaveLength(0);
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps Retry and focused controls reachable with enlarged text and the taller dock", async () => {
  await page.viewport(320, 568);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  try {
    const search = vi
      .fn<() => Promise<SearchHit[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([hit]);
    unmount = mount(
      <Shell path="/search" date="2026-12-14">
        <SearchPage
          shows={[]}
          search={search}
          add={vi.fn().mockRejectedValue(new Error("offline"))}
          preview={() =>
            Promise.resolve([
              { seasonNumber: 1, episodeCount: 3 },
              { seasonNumber: 2, episodeCount: 4 },
            ])
          }
        />
      </Shell>,
    );
    await field.fill("Sky");
    const retry = page.getByRole("button", { name: "Retry search" });
    await expect.element(retry).toBeVisible();
    expect.soft(root.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    await retry.click();
    await page.getByRole("button", { name: "Add Sky Lantern" }).click();
    const through = page.getByLabelText("Through an episode");
    await through.click();
    await expect.element(episode).toBeVisible();
    visible(through.element());
    visible(season.element());
    await episode.selectOptions("2");
    await season.selectOptions("2");
    visible(page.getByText("Episode reset to 1").element());
    episode.element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(confirm).toHaveFocus();
    visible(confirm.element());
    const top = confirm.element().getBoundingClientRect().top;
    await userEvent.keyboard("{Enter}");
    await expect.element(alert).toBeVisible();
    visible(alert.element());
    expect(confirm.element().getBoundingClientRect().top).toBe(top);
    expect.soft(root.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  } finally {
    root.style.fontSize = previous;
  }
});

it.each([
  [320, 568, 1],
  [568, 320, 1],
  [390, 844, 2],
  [568, 320, 2],
  [320, 568, 2],
] as const)(
  "keeps Search and quick Add targets under the query and clear of the tabs at %i × %i, %ix text",
  async (width, height, zoom) => {
    await page.viewport(width, height);
    const original = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(zoom * 100) + "%";
    const hits = Array.from({ length: 9 }, (_, i) => ({
      ...hit,
      name: "Paper Moonlight " + String(i + 1),
      tmdbId: i + 1,
      firstAirDate: "2026-11-03",
    }));
    unmount = mount(
      <Shell path="/search" date="2026-12-14">
        <SearchPage
          shows={[series("Paper Train", { tmdbId: 100 }), series("Paper Wind", { tmdbId: 101 })]}
          search={() => Promise.resolve(hits)}
          add={vi.fn()}
          preview={vi.fn()}
        />
      </Shell>,
    );
    try {
      await field.fill("Paper");
      await expect
        .element(page.getByRole("button", { name: "Add Paper Moonlight 1", exact: true }))
        .toBeVisible();
      await document.fonts.ready;
      if (height === 320 && zoom === 1) {
        const row = page.getByText("Paper Train", { exact: true }).element().closest("a");
        if (!row) throw Error("Missing local result");
        visible(row);
      }
      if (width === 320 && zoom === 2) {
        const title = page.getByText("Paper Train", { exact: true }).element();
        const word = document.createRange();
        const text = title.firstChild;
        if (!text) throw Error("Missing title");
        word.setStart(text, 0);
        word.setEnd(text, 5);
        expect(word.getClientRects()).toHaveLength(1);
      }
      for (const reverse of [false, true]) {
        for (let i = 0; i < 12; i++) {
          await userEvent.tab({ shift: reverse });
          const focus = document.activeElement;
          if (!focus?.closest(".search-page")) throw Error("Lost focus outside Search");
          const box = focus.getBoundingClientRect();
          const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          expect
            .soft(
              focus.contains(target),
              [i, reverse, focus.textContent, box.y, box.bottom, target?.className].join(" "),
            )
            .toBe(true);
        }
      }
      await expect.element(field).toHaveFocus();
    } finally {
      document.documentElement.style.fontSize = original;
    }
  },
);

it("keeps the enlarged query clear of tabs when the keyboard reduces the layout height", async () => {
  await page.viewport(320, 568);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  unmount = mount(
    <Shell path="/search" date="2026-12-14">
      <SearchPage shows={[]} search={vi.fn()} add={vi.fn()} preview={vi.fn()} />
    </Shell>,
  );
  try {
    await field.fill("c");
    await document.fonts.ready;
    await page.viewport(320, 310);
    await expect.element(field).toHaveFocus();
    visible(field.element());
    document.documentElement.style.fontSize = "225%";
    await page.viewport(320, 315);
    visible(field.element());
    const icon = page.getByRole("link", { name: "Search", exact: true });
    expect(icon.element().getBoundingClientRect().right).toBeLessThanOrEqual(innerWidth);
  } finally {
    document.documentElement.style.fontSize = original;
  }
});

it("keeps a long sequel and its year clear of the tabs before and after preview", async () => {
  await page.viewport(360, 800);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  const sequel = {
    ...hit,
    name: "The Midnight Lighthouse Couriers II · An Invitation to the Festival of Lost Railway Stations",
    firstAirDate: "2021-04-01",
  };
  unmount = mount(
    <Shell path="/search" date="2026-12-14">
      <SearchPage
        shows={[series("Old Railway", { tmdbId: 100 })]}
        search={() => Promise.resolve([sequel])}
        add={vi.fn()}
        preview={vi.fn()}
      />
    </Shell>,
  );
  try {
    await field.fill("Railway");
    const opener = page.getByRole("link", { name: /The Midnight Lighthouse/ });
    await expect.element(opener).toBeVisible();
    await document.fonts.ready;
    const checkResult = () => {
      visible(opener.element());
      const box = opener.element().getBoundingClientRect();
      expect(
        opener.element().contains(document.elementFromPoint(box.x + box.width / 2, box.top + 1)),
      ).toBe(true);
    };
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(opener).toHaveFocus();
    checkResult();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(opener).toHaveFocus();
    checkResult();
    await userEvent.tab();
    const quick = page.getByRole("button", { name: "Add " + sequel.name });
    await expect.element(quick).toHaveFocus();
    visible(quick.element());
  } finally {
    root.style.fontSize = previous;
  }
});
