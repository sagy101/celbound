import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { EntryMemory } from "../../ui/entry-memory";
import { swipeAtScale, zoomGestures } from "../../tests/swipe-zoom";
import type { OnRoster } from "./measurement/roster";
import { DiscoverPage } from "./DiscoverPage";
import { themes } from "./themes";
import type { DiscoverCard } from "./types";
import "../../ui/tokens.css";

function item(id: number): DiscoverCard {
  return {
    id,
    tmdbId: id,
    title: "Moon " + String(id),
    genres: [],
    services: [],
    poster: null,
    banner: null,
    trailer: null,
    score: null,
    why: "",
    wildcard: false,
    premiere: null,
    inLibrary: false,
    themes: id % 2 ? ["Isekai", "Supernatural"] : id === 18 ? ["Fantasy", "Ecchi"] : ["Fantasy"],
  };
}
const tab = (name: string) => page.getByRole("tab", { name, exact: true });
const next = () => page.getByRole("button", { name: "Next spread", exact: true });
const title = (id: number) =>
  page.getByRole("heading", { name: "Moon " + String(id), exact: true });

function mount(dismiss: () => Promise<void> = vi.fn(), onRoster: OnRoster = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  function render(source: number | DiscoverCard[], entry = "first") {
    const data = {
      season: "Fall",
      nextSeason: "Winter",
      sequels: [],
      upcoming: [],
      picks:
        typeof source === "number" ? Array.from({ length: source }, (_, i) => item(i + 1)) : source,
    };
    flushSync(() => {
      root.render(
        <EntryMemory entry={entry}>
          <DiscoverPage
            key={entry}
            issue="fixture"
            onRoster={onRoster}
            data={data}
            add={vi.fn()}
            lookup={() => Promise.resolve({})}
            dismiss={dismiss}
          />
        </EntryMemory>,
      );
    });
  }
  render(18);
  return render;
}

it("turns six picks at a time, restores a bookmark on Back and drops a missing spread", async () => {
  const render = mount();
  await expect.element(title(1)).toBeInTheDocument();
  await expect.element(title(7)).not.toBeInTheDocument();
  await next().click();
  await expect.element(title(7)).toBeInTheDocument();
  await expect.element(title(1)).not.toBeInTheDocument();
  await tab("Isekai").click();
  await expect.element(title(11)).toBeInTheDocument();
  await expect.element(title(2)).not.toBeInTheDocument();
  await next().click();
  await expect.element(title(13)).toBeInTheDocument();
  render(18, "second");
  await expect.element(title(1)).toBeInTheDocument();
  await expect.element(tab("For You")).toHaveAttribute("aria-selected", "true");
  render(18);
  await expect.element(title(17)).toBeInTheDocument();
  await expect.element(tab("Isekai")).toHaveAttribute("aria-selected", "true");
  render(8);
  await expect.element(title(7)).toBeInTheDocument();
  render(1);
  await expect.element(title(1)).toBeInTheDocument();
  await expect.element(next()).not.toBeInTheDocument();
});

it("navigates the bookmarks by keyboard without losing focus or overflowing the page", async () => {
  await page.viewport(360, 800);
  mount();
  document.documentElement.style.fontSize = "200%";
  onTestFinished(() => {
    document.documentElement.style.removeProperty("font-size");
  });
  await tab("For You").click();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(tab("Isekai")).toHaveFocus();
  await userEvent.keyboard("{End}");
  const selected = page.getByRole("tab", { selected: true });
  await expect.element(selected).toHaveFocus();
  await userEvent.keyboard("{Home}");
  await expect.element(tab("For You")).toHaveFocus();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
});

it.each(zoomGestures)("leaves zoom and multitouch alone · $name", async (gesture) => {
  await page.viewport(390, 844);
  mount();
  const panel = document.querySelector(".season-mast");
  if (!panel) throw Error("Missing illustrated control");
  swipeAtScale(panel, 280, 80, 90, gesture);
  await expect.element(title(gesture.allowed ? 7 : 1)).toBeInTheDocument();
});

it("keeps the active bookmark visible when the text is enlarged after choosing it", async () => {
  await page.viewport(390, 844);
  mount();
  const choice = tab("Supernatural");
  await choice.click();
  const visible = () => {
    const box = choice.element().getBoundingClientRect();
    return box.left >= 15 && box.right <= innerWidth - 15;
  };
  await expect.poll(visible).toBe(true);
  document.documentElement.style.fontSize = "200%";
  onTestFinished(() => {
    document.documentElement.style.removeProperty("font-size");
  });
  await expect.poll(visible, { timeout: 1200 }).toBe(true);
});

it("follows a drag back to the original page and cancels an interrupted pull", async () => {
  await page.viewport(390, 844);
  mount();
  const panel = document.querySelector(".season-mast");
  const art = panel?.querySelector(".theme-art");
  if (!panel || !art) throw Error("Missing illustrated control");
  const left = () => art.getBoundingClientRect().left;
  const origin = left();
  const touch = (type: string, clientX: number) => {
    const point = new Touch({ target: art, identifier: 1, clientX, clientY: 80 });
    art.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        touches: type === "touchend" ? [] : [point],
        changedTouches: [point],
      }),
    );
  };
  touch("touchstart", 260);
  touch("touchmove", 165);
  const pulled = left();
  expect(pulled).toBeLessThan(origin);
  touch("touchmove", 230);
  expect(left()).toBeGreaterThan(pulled);
  touch("touchend", 230);
  await expect.poll(left).toBe(origin);
  touch("touchstart", 260);
  touch("touchmove", 145);
  window.dispatchEvent(new Event("blur"));
  touch("touchend", 145);
  await expect.poll(left).toBe(origin);
  await expect.element(title(1)).toBeInTheDocument();
});

it("honors reduced motion and cycles the spreads within a theme", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    mount();
    await tab("Isekai").click();
    const panel = page.getByRole("tabpanel", { name: "Isekai" }).element();
    await page.getByRole("button", { name: "Previous spread", exact: true }).click();
    await expect.element(title(17)).toBeInTheDocument();
    await next().click();
    await expect.element(title(1)).toBeInTheDocument();
    await expect.element(title(2)).not.toBeInTheDocument();
    expect(panel.getAnimations({ subtree: true })).toHaveLength(0);
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps every bookmark and moves keyboard focus to the remaining pick after dismissing a title", async () => {
  const render = mount();
  render(2);
  await expect.element(tab("Isekai")).toBeInTheDocument();
  const hide = page.getByRole("button", { name: "Not interested in Moon 1" });
  hide.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(tab("Isekai")).toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Add Moon 2" }), { timeout: 1200 })
    .toHaveFocus();
});

it.each(["listings", "story"])(
  "keeps an open %s when a hide completes on an earlier spread",
  async (kind) => {
    const save = deferred<undefined>();
    mount(() => save.promise);
    const hide = page.getByRole("button", { name: "Not interested in Moon 1" });
    hide.element().focus();
    await userEvent.keyboard("{Enter}");
    await next().click();
    const opener = title(7)
      .element()
      .closest("article")
      ?.querySelector(kind === "listings" ? ".watch-directory" : "h3 a");
    if (!(opener instanceof HTMLElement)) throw Error("No opener");
    opener.focus();
    await userEvent.keyboard("{Enter}");
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    const button = dialog.getByRole("button", {
      name: kind === "listings" ? "Close" : "Next story",
      exact: true,
    });
    await expect.element(button).toBeEnabled();
    button.element().focus();
    save.resolve(undefined);
    await expect.element(page.getByText("Moon 1 hidden", { exact: true })).toBeInTheDocument();
    await expect.element(button, { timeout: 900 }).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement === opener).toBe(true);
  },
);

it("opens a direct story link on its spread and leaves the matching cover on close", async () => {
  const original = window.location.href;
  onTestFinished(() => {
    history.replaceState(history.state, "", original);
  });
  history.replaceState(history.state, "", "#anime-17");
  const report = vi.fn<OnRoster>();
  mount(vi.fn(), report);
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect
    .element(dialog.getByRole("button", { name: "Next story", exact: true }), { timeout: 1200 })
    .toBeEnabled();
  await userEvent.keyboard("{Escape}");
  expect(report.mock.calls.map(([, r]) => r.ids)).toEqual([[13, 14, 15, 16, 17, 18]]);
  await expect.element(title(17)).toBeInTheDocument();
  await expect.element(title(1)).not.toBeInTheDocument();
});

it("leaves the Ecchi bookmark selected when the last match disappears", async () => {
  const render = mount();
  await tab("Ecchi").click();
  await expect.element(title(18)).toBeInTheDocument();
  await expect.element(title(2)).not.toBeInTheDocument();
  render(17);
  await expect.element(tab("Ecchi")).toHaveAttribute("aria-selected", "true");
  await expect.element(title(1)).not.toBeInTheDocument();
  await expect.element(page.getByText("No Ecchi picks right now.")).toBeVisible();
  await tab("For You").click();
  await expect.element(tab("For You")).toHaveAttribute("aria-selected", "true");
});

const completeShelf = () =>
  themes.slice(1).map((theme, i) => ({ ...item(i + 1), themes: [theme] }));
const allCategories = () => page.getByRole("button", { name: "All categories", exact: true });
const contents = () => page.getByRole("dialog", { name: "Anime categories" });
const category = (name: string) => contents().getByRole("button", { name, exact: true });

it("opens every populated category in one tap and brings a distant bookmark into view", async () => {
  await page.viewport(390, 844);
  const render = mount();
  render(completeShelf());
  await expect.element(allCategories()).toBeVisible();
  const left = allCategories().element().getBoundingClientRect().left;
  await allCategories().click();
  await expect.element(contents()).toBeVisible();
  for (const theme of themes) {
    await expect
      .element(category(theme))
      .toHaveAttribute("aria-pressed", String(theme === "For You"));
  }
  await category("Ecchi").click();
  await expect.element(contents()).not.toBeInTheDocument();
  await expect.element(title(themes.indexOf("Ecchi"))).toBeInTheDocument();
  await expect.element(tab("Ecchi")).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => tab("Ecchi").element().getBoundingClientRect().right)
    .toBeLessThanOrEqual(left);
  expect(allCategories().element().getBoundingClientRect().left).toBe(left);
});

it("dismisses the contents or picks the active category without losing the spread", async () => {
  await page.viewport(360, 800);
  mount();
  await next().click();
  for (const action of ["Escape", "Close categories", "For You"]) {
    await allCategories().click();
    await expect.element(contents()).toBeVisible();
    await expect.element(category("Mystery")).toBeInTheDocument();
    if (action === "Escape") await userEvent.keyboard("{Escape}");
    else await category(action).click();
    await expect.element(contents()).not.toBeInTheDocument();
    if (action !== "For You") await expect.element(allCategories()).toHaveFocus();
    await expect.element(title(7)).toBeInTheDocument();
  }
});

it("shows the index only when the bookmarks overflow", async () => {
  await page.viewport(360, 800);
  mount();
  await expect.element(allCategories()).toBeVisible();
  await page.viewport(1440, 900);
  const strip = page.getByRole("tablist", { name: "Anime themes" }).element();
  const width = strip.parentElement?.clientWidth ?? 0;
  expect(width).toBeGreaterThan(0);
  await expect.poll(() => !!allCategories().query()).toBe(strip.scrollWidth > width);
  await expect.element(tab("Ecchi")).toBeVisible();
});

it("keeps the contents usable by keyboard with enlarged text and reduced motion", async () => {
  await page.viewport(360, 800);
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    document.documentElement.style.fontSize = "200%";
    const render = mount();
    render(completeShelf());
    await expect.element(allCategories()).toBeVisible();
    allCategories().element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(contents()).toBeVisible();
    const sheet = contents().element();
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    expect(sheet.getAnimations({ subtree: true })).toHaveLength(0);
    category("Ecchi").element().focus();
    for (const theme of themes.slice(0, -1).reverse()) {
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      const choice = category(theme).element();
      expect(choice).toHaveFocus();
      const { x, y, width, height } = choice.getBoundingClientRect();
      expect(choice.contains(document.elementFromPoint(x + width / 2, y + height / 2)), theme).toBe(
        true,
      );
    }
    category("Supernatural").element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(tab("Supernatural")).toHaveAttribute("aria-selected", "true");
    await expect.element(contents()).not.toBeInTheDocument();
  } finally {
    document.documentElement.style.removeProperty("font-size");
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("keeps the entire illustrated index available even with one or no picks", async () => {
  await page.viewport(390, 844);
  const render = mount();
  for (const count of [1, 0]) {
    render(count);
    await expect.element(allCategories()).toBeVisible();
    await allCategories().click();
    for (const theme of themes) await expect.element(category(theme)).toBeVisible();
    expect(contents().element().querySelectorAll(".theme-art")).toHaveLength(themes.length);
    await category("Mystery").click();
    await expect.element(tab("Mystery")).toHaveAttribute("aria-selected", "true");
    await expect.element(page.getByText("No Mystery picks right now.")).toBeVisible();
    await tab("For You").click();
  }
});
