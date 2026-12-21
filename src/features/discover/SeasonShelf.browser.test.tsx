import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { EntryMemory } from "../../ui/entry-memory";
import { swipeAtScale, zoomGestures } from "../../tests/swipe-zoom";
import type { OnRoster } from "./measurement/roster";
import { DiscoverPage } from "./DiscoverPage";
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
  function render(total: number, entry = "first") {
    const data = {
      season: "Fall",
      nextSeason: "Winter",
      sequels: [],
      upcoming: [],
      picks: Array.from({ length: total }, (_, i) => item(i + 1)),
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

it("keeps keyboard focus on the remaining pick when the theme controls disappear", async () => {
  const render = mount();
  render(2);
  await expect.element(tab("Isekai")).toBeInTheDocument();
  const hide = page.getByRole("button", { name: "Not interested in Moon 1" });
  hide.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(tab("Isekai")).not.toBeInTheDocument();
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

it("finds an Ecchi pick on a later spread and retires its bookmark when no matches remain", async () => {
  const render = mount();
  await tab("Ecchi").click();
  await expect.element(title(18)).toBeInTheDocument();
  await expect.element(title(2)).not.toBeInTheDocument();
  render(17);
  await expect.element(tab("Ecchi")).not.toBeInTheDocument();
  await expect.element(tab("For You")).toHaveAttribute("aria-selected", "true");
});
