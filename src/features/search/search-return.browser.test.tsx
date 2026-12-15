import { deferred } from "../../tests/deferred";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Shell } from "../../ui/shell";
import { SearchPage } from "./SearchPage";
import "../../ui/tokens.css";

const titles = Array.from({ length: 30 }, (_, index) => ({
  name: index === 15 ? "Paper 1" : "Paper " + String(index),
  tmdbId: index + 1,
  inLibrary: false,
  firstAirDate: null,
  posterPath: null,
}));
const field = page.getByRole("searchbox");
const target = page.getByRole("button", { name: "Add Paper 1", exact: true }).last();
const back = page.getByRole("button", { name: "Back to results" });
const title = page.getByRole("heading", { name: "Paper 1", exact: true });
let unmount: () => void;
afterEach(() => {
  unmount();
});

async function start(width = 390, height = 640) {
  await page.viewport(width, height);
  const response = deferred<{ seasonNumber: number; episodeCount: number }[]>();
  const preview = vi.fn(() => response.promise);
  const saving = deferred<undefined>();
  const add = vi.fn(() => saving.promise);
  const search = vi.fn(() => Promise.resolve(titles));
  unmount = mount(<SearchPage shows={[]} search={search} preview={preview} add={add} />);
  await field.fill("Paper");
  await expect.element(target).toBeVisible();
  const button = target.element();
  button.scrollIntoView({ block: "center" });
  // A centred control would also pass if Back always used scrollIntoView.
  window.scrollBy(0, -72);
  button.focus({ preventScroll: true });
  const top = button.getBoundingClientRect().top;
  const scroll = window.scrollY;
  expect(scroll).toBeGreaterThan(500);
  await userEvent.keyboard("{Enter}");
  await expect.element(title).toHaveFocus();
  return {
    add,
    search,
    top,
    scroll,
    preview,
    response,
    saving,
  };
}

it("returns by keyboard to the correct same-name Add without reopening the keyboard or searching again", async () => {
  const { top, scroll, search, add } = await start();
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(back).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toHaveValue("Paper");
  expect.soft(document.activeElement).toBe(target.element());
  expect.soft(window.scrollY).toBe(scroll);
  expect(target.element().getBoundingClientRect().top).toBe(top);
  expect(search).toHaveBeenCalledTimes(1);
  expect(add).not.toHaveBeenCalled();
});

it("turns only the chosen insert in and out while leaving the controls still", async () => {
  await start();
  const paper = title.element().parentElement;
  if (!paper) throw Error("Missing insert");
  expect.soft(paper.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
  expect(back.element().getAnimations()).toHaveLength(0);
  await back.click();
  const row = target.element().parentElement;
  if (!row) throw Error("Missing result");
  expect(row.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
  expect(target.element().getAnimations()).toHaveLength(0);
  expect(row.previousElementSibling?.getAnimations({ subtree: true })).toHaveLength(0);
});

it("cancels a pending season read with Escape, ignores late results and protects a pending save", async () => {
  const { preview, response, add, saving } = await start();
  await page.getByLabelText("Through an episode").click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Loading seasons…");
  expect(preview).toHaveBeenCalledWith(16);
  await userEvent.keyboard("{Escape}");
  await expect.element(target, { timeout: 600 }).toHaveFocus();
  response.resolve([]);
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByLabelText("Nothing watched")).toBeChecked();
  await page.getByRole("button", { name: "Add to library" }).click();
  await expect.element(back).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("status")).toHaveTextContent("Adding to library…");
  expect(add.mock.calls).toHaveLength(1);
  // A same-page jump during a save can keep Search mounted after success.
  saving.resolve(undefined);
  await expect.element(back, { timeout: 800 }).not.toBeInTheDocument();
  await expect.element(target).toHaveFocus();
});

it("keeps the same bookmark with no page motion when reduced motion is requested", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const { scroll } = await start();
    expect(title.element().parentElement?.getAnimations({ subtree: true })).toHaveLength(0);
    await back.click();
    expect(target.element().parentElement?.getAnimations({ subtree: true })).toHaveLength(0);
    expect(document.activeElement).toBe(target.element());
    expect(window.scrollY).toBe(scroll);
    const sibling = page.getByRole("button", { name: "Add Paper 14", exact: true }).element();
    expect(getComputedStyle(target.element()).backgroundColor).not.toBe(
      getComputedStyle(sibling).backgroundColor,
    );
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps the focused Add on screen when the phone rotates while the insert is open", async () => {
  await start();
  await page.viewport(640, 320);
  await back.click();
  const button = target.element();
  const box = button.getBoundingClientRect();
  expect(document.activeElement).toBe(button);
  expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(button);
});

it.each([
  [390, 640],
  [800, 360],
])(
  "shows Back and the focused Add title after preview closes, then restores the result at %i × %i",
  async (width, height) => {
    const { scroll } = await start(width, height);
    await back.click();
    await page.getByRole("link", { name: "Paper 1", exact: true }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: "Add to library" }).click();
    await expect.poll(() => location.hash).toBe("");
    await expect.element(title).toHaveFocus();
    for (const control of [back.element(), title.element()]) {
      const box = control.getBoundingClientRect();
      expect.soft(box.top).toBeGreaterThanOrEqual(0);
      expect(
        control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true);
    }
    await back.click();
    await expect.element(target).toHaveFocus();
    expect(window.scrollY).toBe(scroll);
  },
);

it("Forward replaces a different open Add with its preview and Back returns to that result", async () => {
  const { add, response, search } = await start(800, 360);
  await back.click();
  const link = page.getByRole("link", { name: "Paper 14", exact: true });
  const story = page.getByRole("dialog", { name: "Paper 14" });
  const url = location.href;
  try {
    await link.click();
    await expect.element(story).toBeVisible();
    history.back();
    await expect.element(link).toHaveFocus();

    await target.click();
    await page.getByLabelText("Through an episode").click();
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading seasons…");
    history.forward();
    await expect.element(story, { timeout: 1000 }).toBeVisible();
    response.resolve([]);
    await expect.element(story.getByRole("button", { name: "Close", exact: true })).toHaveFocus();
    history.back();
    await expect.element(link).toHaveFocus();
    await expect.element(field).toHaveValue("Paper");
    expect(back.all()).toHaveLength(0);
    expect(search).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "", url);
  }
});

it("keeps the Add destination after using Skip to content before opening a preview", async () => {
  const url = location.href;
  const add = vi.fn();
  unmount = mount(
    <Shell path="/search" date="2026-12-15">
      <SearchPage
        shows={[]}
        search={() => Promise.resolve(titles)}
        preview={() => Promise.resolve([])}
        add={add}
      />
    </Shell>,
  );
  try {
    await field.fill("Paper");
    await expect.element(target).toBeVisible();
    page.getByRole("link", { name: "Skip to content" }).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => location.hash).toBe("#content");
    await page.getByRole("link", { name: "Paper 1", exact: true }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: "Add to library" }).click();
    await expect.poll(() => location.hash).toBe("#content");
    await expect.element(title, { timeout: 900 }).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(target).toHaveFocus();
    expect(add).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "", url);
  }
});

it.each(["before Back", "after Back"])(
  "keeps the submitted picker through Forward and recovers a failure %s",
  async (failure) => {
    const { add, preview } = await start();
    let reject!: (error: Error) => void;
    add.mockImplementationOnce(
      () =>
        new Promise<undefined>((_, fail) => {
          reject = fail;
        }),
    );
    preview.mockResolvedValueOnce([{ seasonNumber: 1, episodeCount: 4 }]);
    const link = page.getByRole("link", { name: "Paper 14", exact: true });
    const story = page.getByRole("dialog", { name: "Paper 14" });
    const submit = page.getByRole("button", { name: "Add to library" });
    const episode = page.getByLabelText("Episode", { exact: true });
    const url = location.href;
    try {
      await back.click();
      await link.click();
      await expect.element(story).toBeVisible();
      history.back();
      await expect.element(link).toHaveFocus();
      await target.click();
      await page.getByLabelText("Through an episode").click();
      await episode.selectOptions("3");
      await submit.click();
      await expect.element(back).toBeDisabled();
      history.forward();
      await expect.element(story).toBeVisible();
      await expect
        .element(story.getByRole("button", { name: "Add to library" }), { timeout: 800 })
        .toBeDisabled();
      if (failure === "before Back") {
        reject(Error("retry"));
        await new Promise(requestAnimationFrame);
      }
      history.back();
      await expect.element(story).not.toBeInTheDocument();
      await expect.element(episode).toHaveValue("3");
      if (failure === "after Back") {
        await expect.element(back).toBeDisabled();
        await expect.element(page.getByRole("button", { name: "Adding…" })).toBeDisabled();
        reject(Error("retry"));
      }
      await expect
        .element(page.getByRole("alert"))
        .toHaveTextContent("Couldn’t add this show. Try adding it again.");
      await expect.element(submit, { timeout: 1000 }).toHaveFocus();
      expect(add).toHaveBeenCalledTimes(1);
      await userEvent.keyboard("{Enter}");
      expect(add.mock.calls).toEqual(
        Array.from({ length: 2 }, () => [
          16,
          { kind: "episode", seasonNumber: 1, episodeNumber: 3 },
        ]),
      );
    } finally {
      history.replaceState(null, "", url);
    }
  },
);

async function openDeepStory() {
  await page.viewport(360, 800);
  const add = vi.fn();
  const search = vi.fn(() => Promise.resolve(titles));
  unmount = mount(
    <Shell path="/search" date="2026-12-15">
      <SearchPage shows={[]} search={search} preview={vi.fn()} add={add} />
    </Shell>,
  );
  await field.fill("Paper");
  const link = page.getByRole("link", { name: "Paper 1", exact: true }).last();
  await expect.element(link).toBeVisible();
  await document.fonts.ready;
  const result = link.element();
  result.scrollIntoView({ block: "center", behavior: "instant" });
  window.scrollBy(0, -54);
  result.focus({ preventScroll: true });
  const top = result.getBoundingClientRect().top;
  const scroll = window.scrollY;
  expect(scroll).toBeGreaterThan(500);
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: "Close", exact: true })).toHaveFocus();
  return { link, top, scroll, search, add };
}

it("keeps the same deep story at its reading position when text grows behind the jacket", async () => {
  const url = location.href;
  const root = document.documentElement;
  const font = root.style.fontSize;
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const { link, top, search, add } = await openDeepStory();
    expect(page.getByRole("dialog").element().getAnimations({ subtree: true })).toHaveLength(0);
    root.style.fontSize = "200%";
    await document.fonts.ready;
    history.back();
    await expect.element(link).toHaveFocus();
    await new Promise(requestAnimationFrame);
    expect(Math.abs(link.element().getBoundingClientRect().top - top)).toBeLessThan(1);
    expect(link.element().getAnimations({ subtree: true })).toHaveLength(0);
    expect(search).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
  } finally {
    root.style.fontSize = font;
    history.replaceState(null, "", url);
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("unfolds just the portrait jacket and returns it to the matching result on an interrupted opening", async () => {
  const url = location.href;
  try {
    const { link, scroll, add } = await openDeepStory();
    const story = page.getByRole("dialog");
    const action = story.getByRole("button", { name: "Add to library" }).element();
    const first = action.getBoundingClientRect();
    const jacket = story.element().querySelector(".story-plate");
    if (!jacket) throw Error("Missing jacket");
    const opening = jacket.getAnimations()[0];
    if (!opening) throw Error("Missing jacket turn");
    opening.pause();
    opening.currentTime = 50;
    const turning = jacket.getBoundingClientRect();
    opening.currentTime = 0;
    expect(jacket.getBoundingClientRect().height).toBeLessThan(turning.height);
    expect(action.getBoundingClientRect().top).toBe(first.top);
    expect(action.getAnimations()).toHaveLength(0);
    history.back();
    await expect.element(link).toHaveFocus();
    await new Promise(requestAnimationFrame);
    expect(window.scrollY).toBe(scroll);
    expect(link.element().getAnimations({ subtree: true }).length).toBeGreaterThan(0);
    expect(link.element().getAnimations()).toHaveLength(0);
    expect(
      page
        .getByRole("link", { name: "Paper 1", exact: true })
        .first()
        .element()
        .getAnimations({ subtree: true }),
    ).toHaveLength(0);
    expect(add).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "", url);
  }
});
