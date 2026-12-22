import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { EntryMemory } from "../../ui/entry-memory";
import { Shell } from "../../ui/shell";
import { DiscoverPage } from "./DiscoverPage";
import type { DiscoverCard } from "./types";
import type { OnRoster } from "./measurement/roster";
import type { OnView } from "./measurement/observe";
import type { AddPick } from "./usePickActions";
import "../../ui/tokens.css";

function pick(id: number): DiscoverCard {
  return {
    id,
    tmdbId: 100 + id,
    title: "Volume " + String(id),
    poster: null,
    banner: null,
    trailer: null,
    genres: ["Mystery"],
    services: [],
    premiere: "7 May 1996",
    score: 81,
    why: "Your library favours Mystery",
    wildcard: false,
    inLibrary: false,
  };
}
const volumes = (count: number) => Array.from({ length: count }, (_, i) => pick(i + 1));
const data = {
  season: "Fall",
  nextSeason: "Winter",
  sequels: [pick(50)],
  picks: [pick(51)],
  upcoming: [pick(52), pick(53), pick(54), pick(55)],
};
const region = () => page.getByRole("region", { name: "From the archives" });
const link = (id: number) => page.getByRole("link", { name: pick(id).title, exact: true });
const more = () => page.getByRole("button", { name: "Show more archive picks" });
const button = (name: string) => page.getByRole("button", { name, exact: true });
let cleanup: () => void;
afterEach(async () => {
  cleanup();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
  document.documentElement.style.removeProperty("font-size");
});
function show(
  loadArchive: () => Promise<DiscoverCard[]>,
  dismiss = vi.fn<(id: number) => Promise<void>>().mockResolvedValue(undefined),
  supplements: DiscoverCard[] = [],
  base = data,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  const add = vi.fn<AddPick>().mockResolvedValue({ inserted: true });
  const onView = vi.fn<OnView>();
  const onRoster = vi.fn<OnRoster>();
  const archiveView = vi.fn<(issue: string, view: Parameters<OnView>[0]) => void>();
  function update(tracked: number[] = [], dismissed: number[] = []) {
    flushSync(() => {
      root.render(
        <Shell path="/discover" date="2026-12-14">
          <DiscoverPage
            data={{ ...base, categoryPicks: supplements }}
            issue="issue"
            onRoster={onRoster}
            loadArchive={loadArchive}
            add={add}
            dismiss={dismiss}
            onView={onView}
            onArchiveView={archiveView}
            eligibility={{ tracked, dropped: [], dismissed }}
          />
        </Shell>,
      );
    });
  }
  update();
  return { add, dismiss, onView, archiveView, update, onRoster };
}

it("attributes an opened later archive volume only to its own issue and displayed slot", async () => {
  const cards = volumes(9).map((card) => ({ ...card, archiveIssue: "earlier" }));
  const { archiveView, onView, update } = show(() => Promise.resolve(cards));
  update([101]);
  await expect.element(more()).toBeVisible();
  expect(archiveView).not.toHaveBeenCalled();
  await more().click();
  await link(8).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(link(8)).toHaveFocus();
  expect(archiveView).toHaveBeenCalledWith("earlier", {
    id: 8,
    lead: false,
    position: 7,
    kind: "action",
  });
  expect(onView.mock.calls.some(([view]) => view.id === 8)).toBe(false);
});
it("keeps this season usable while older picks load, fail and retry independently", async () => {
  let fail!: () => void;
  const held = new Promise<DiscoverCard[]>((_, reject) => {
    fail = () => {
      reject(Error("unavailable"));
    };
  });
  const load = vi
    .fn<() => Promise<DiscoverCard[]>>()
    .mockReturnValueOnce(held)
    .mockResolvedValue([]);
  show(load);
  await expect
    .element(region().getByRole("status"), { timeout: 800 })
    .toHaveTextContent("Finding earlier releases…");
  await link(51).click();
  fail();
  await expect.element(page.getByRole("dialog", { name: pick(51).title })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link(51)).toHaveFocus();
  await expect
    .element(region().getByRole("alert"))
    .toHaveTextContent("Earlier releases could not load.");
  await button("Retry archive").click();
  await expect.element(region().getByRole("status")).toHaveTextContent("No earlier matches found.");
  await expect.element(page.getByRole("heading", { name: "From the archives" })).toHaveFocus();
  expect(load).toHaveBeenCalledTimes(2);
  await expect.element(link(52)).toBeVisible();
});

it("reserves the other sections and rechecks late results against current eligibility", async () => {
  let finish!: (cards: DiscoverCard[]) => void;
  const held = new Promise<DiscoverCard[]>((resolve) => {
    finish = resolve;
  });
  const load = vi.fn(() => held);
  const { update, add, onView, archiveView } = show(load);
  update([101], [2]);
  finish([
    ...volumes(3),
    pick(50),
    { ...pick(51), tmdbId: 999 },
    { ...pick(8), tmdbId: 152 },
    { ...pick(9), tmdbId: 103 },
    { ...pick(10), inLibrary: true },
  ]);
  await expect.element(link(3), { timeout: 800 }).toBeVisible();
  expect(region().getByRole("article").all()).toHaveLength(1);
  expect(region().element().textContent).toContain("7 May 1996");
  expect(region().element().textContent).toContain("Your library favours Mystery");
  expect(
    page
      .getByRole("heading", { level: 2 })
      .all()
      .map((item) => item.element().textContent),
  ).toEqual([
    "Sequels & new seasons",
    "For you this season",
    "From the archives",
    "Upcoming",
    "Credits",
  ]);
  await button("Add Volume 3").click();
  expect(add).toHaveBeenCalledExactlyOnceWith(103, 3);
  expect(onView.mock.calls.some(([view]) => view.id === 3)).toBe(false);
  expect(archiveView).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "reveals six at a time and returns from a later story, reduced motion %s",
  async (reduced) => {
    await page.viewport(360, 800);
    document.documentElement.style.fontSize = "200%";
    if (reduced)
      await cdp().send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    show(() => Promise.resolve(volumes(13)));
    await expect.element(more(), { timeout: 800 }).toBeVisible();
    await document.fonts.ready;
    expect(region().getByRole("article").all()).toHaveLength(6);
    const first = link(1).element();
    more().element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(link(7)).toHaveFocus();
    expect(region().getByRole("article").all()).toHaveLength(12);
    expect(link(1).element()).toBe(first);
    const card = link(7).element().closest("article");
    if (!card) throw Error("Missing archive pick");
    const art = card.querySelector(".discover-art");
    if (!art) throw Error("Missing cover");
    expect(art.getAnimations({ subtree: true }).length > 0).toBe(!reduced);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
    await userEvent.keyboard("{Enter}{ArrowRight}");
    await expect.element(page.getByRole("dialog", { name: pick(8).title })).toBeVisible();
    history.back();
    await expect.element(link(7)).toHaveFocus();
    await more().click();
    await expect.element(link(13)).toHaveFocus();
    await expect.element(more()).not.toBeInTheDocument();
    await button("Not interested in Volume 13").click();
    await expect.element(link(13)).not.toBeInTheDocument();
    await expect.element(button("Add Volume 12")).toHaveFocus();
  },
);

it("keeps the reader's place when the open archive title becomes ineligible", async () => {
  const { update } = show(() => Promise.resolve(volumes(7)));
  await expect.element(link(6), { timeout: 800 }).toBeVisible();
  await link(6).click();
  await expect.element(page.getByRole("dialog", { name: pick(6).title })).toBeVisible();
  update([106]);
  await expect.element(page.getByText("Hidden from Discover")).toBeVisible();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("dialog", { name: pick(7).title })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link(7)).toHaveFocus();
  await expect.element(more()).not.toBeInTheDocument();
});

it("returns focus to the archive after the last dismissal", async () => {
  show(() => Promise.resolve(volumes(1)));
  await expect.element(link(1), { timeout: 800 }).toBeVisible();
  await button("Not interested in Volume 1").click();
  await expect.element(region().getByRole("status")).toHaveTextContent("No more archive picks.");
  await expect.element(page.getByRole("heading", { name: "From the archives" })).toHaveFocus();
});

it("keeps the current Upcoming title in place when earlier picks arrive late", async () => {
  await page.viewport(360, 800);
  let finish!: (cards: DiscoverCard[]) => void;
  show(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await document.fonts.ready;
  const upcoming = link(52).element();
  upcoming.focus();
  upcoming.scrollIntoView({ block: "center", behavior: "instant" });
  const top = upcoming.getBoundingClientRect().top;
  finish(volumes(6));
  await expect.element(link(6), { timeout: 800 }).toBeInTheDocument();
  expect(Math.abs(upcoming.getBoundingClientRect().top - top)).toBeLessThan(1);
  expect(document.activeElement).toBe(upcoming);
});

it.each([
  ["Tab", 800, 360, 11],
  ["scroll", 800, 360, 10],
  ["scroll", 360, 800, 11],
] as const)(
  "keeps the new title in view after a late hide following %s at %i × %i",
  async (move, width, height, id) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = "200%";
    const held = pendingHide();
    const dismiss = vi
      .fn<(id: number) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(held.promise);
    show(() => Promise.resolve(volumes(17)), dismiss);
    await expect.element(more()).toBeVisible();
    await document.fonts.ready;
    await more().click();
    await button("Not interested in Volume 7").click();
    await expect.element(button("Add Volume 8")).toHaveFocus();
    await button("Not interested in Volume 8").click();
    const title = link(id).element();
    if (move === "Tab") {
      button("Not interested in Volume 10").element().focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(title);
    } else {
      // Exercise a browser without scroll anchoring on the single-column shelf.
      if (width === 360) region().element().style.overflowAnchor = "none";
      window.scrollBy({ top: title.getBoundingClientRect().top - 40, behavior: "instant" });
    }
    const before = title.getBoundingClientRect().top;
    expect(before).toBeGreaterThan(0);
    expect(title.getBoundingClientRect().bottom).toBeLessThan(innerHeight);
    held.finish();
    await expect.element(link(8)).not.toBeInTheDocument();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = title.getBoundingClientRect();
    expect(Math.abs(box.top - before)).toBeLessThan(1);
    expect(
      title.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    ).toBe(true);
    if (move === "Tab") expect(document.activeElement).toBe(title);
    else expect(document.activeElement).toBe(document.body);
  },
);

function pendingHide() {
  let finish!: () => void;
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

async function hideByKeyboard(id: number) {
  const hide = button("Not interested in Volume " + String(id)).element();
  hide.scrollIntoView({ block: "center", behavior: "instant" });
  hide.focus({ preventScroll: true });
  await userEvent.keyboard("{Enter}");
  return hide;
}

function expectAddFocus(id: number) {
  const next = button("Add Volume " + String(id)).element();
  expect(next).toHaveFocus();
  const { x, y, width, height } = next.getBoundingClientRect();
  expect(next.contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
}

it.each([100, 200])(
  "keeps the Upcoming hide handoff when the archive arrives at %i percent text",
  async (scale) => {
    await page.viewport(360, 800);
    document.documentElement.style.fontSize = String(scale) + "%";
    let publish!: (cards: DiscoverCard[]) => void;
    const hidden = pendingHide();
    show(
      () =>
        new Promise((resolve) => {
          publish = resolve;
        }),
      vi.fn(() => hidden.promise),
    );
    await expect.element(link(52)).toBeVisible();
    await document.fonts.ready;
    const hide = await hideByKeyboard(52);
    const before = hide.getBoundingClientRect().top;
    publish(volumes(9));
    await expect.element(link(5)).toBeInTheDocument();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(Math.abs(hide.getBoundingClientRect().top - before)).toBeLessThan(1);
    hidden.finish();
    await expect.element(link(52)).not.toBeInTheDocument();
    expectAddFocus(53);
  },
);

it.each([
  [360, 5, false],
  [800, 4, false],
  [1440, 2, false],
  [360, 5, true],
] as const)(
  "hands focus to the latest overlapping hide at width %i, last target %i, reversed %s",
  async (width, lastId, reversed) => {
    await page.viewport(width, width === 800 ? 360 : 800);
    const first = pendingHide();
    const last = pendingHide();
    const dismiss = vi
      .fn<(id: number) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(last.promise);
    show(() => Promise.resolve(volumes(8)), dismiss);
    await expect.element(link(1)).toBeVisible();
    await document.fonts.ready;
    await hideByKeyboard(1);
    const pending = await hideByKeyboard(lastId);
    expect(dismiss).toHaveBeenCalledTimes(2);
    if (!reversed) {
      const top = pending.getBoundingClientRect().top;
      first.finish();
      await expect.element(link(1)).not.toBeInTheDocument();
      expect(document.activeElement).toBe(document.body);
      expect(Math.abs(pending.getBoundingClientRect().top - top)).toBeLessThan(1);
    }
    last.finish();
    await expect.element(link(lastId)).not.toBeInTheDocument();
    expectAddFocus(lastId + 1);
    if (reversed) {
      first.finish();
      await expect.element(link(1)).not.toBeInTheDocument();
      expectAddFocus(lastId + 1);
    }
  },
);

it("retains a story opened during a pending dismissal and hands focus to its successor", async () => {
  let finish!: () => void;
  const dismiss = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  show(() => Promise.resolve(volumes(8)), dismiss);
  await expect.element(more(), { timeout: 800 }).toBeVisible();
  await more().click();
  await button("Not interested in Volume 7").click();
  await link(7).click();
  await expect.element(page.getByRole("dialog", { name: pick(7).title })).toBeVisible();
  finish();
  await expect.element(page.getByText("Hidden from Discover")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link(8)).toHaveFocus();
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(7, 107);
});

it("resolves a direct archive story beyond the first six without reloading the season", async () => {
  const previous = location.href;
  history.replaceState(null, "", "#anime-8");
  try {
    show(() => Promise.resolve(volumes(8)));
    await expect
      .element(page.getByRole("dialog", { name: pick(8).title }), { timeout: 800 })
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  } finally {
    history.replaceState(null, "", previous);
  }
});

it("keeps the focused archive heading and first match visible after retry", async () => {
  await page.viewport(360, 800);
  let finish!: (cards: DiscoverCard[]) => void;
  const held = new Promise<DiscoverCard[]>((resolve) => {
    finish = resolve;
  });
  const load = vi
    .fn<() => Promise<DiscoverCard[]>>()
    .mockRejectedValueOnce(Error("Unavailable"))
    .mockReturnValueOnce(held);
  show(load);
  const retry = button("Retry archive");
  await expect.element(retry, { timeout: 800 }).toBeVisible();
  await document.fonts.ready;
  const heading = page.getByRole("heading", { name: "From the archives" }).element();
  heading.scrollIntoView({ block: "start", behavior: "instant" });
  await retry.click();
  const before = heading.getBoundingClientRect().top;
  finish(volumes(6));
  await expect.element(link(1), { timeout: 800 }).toBeVisible();
  expect(document.activeElement).toBe(heading);
  expect(Math.abs(heading.getBoundingClientRect().top - before)).toBeLessThan(1);
  const title = link(1).element().getBoundingClientRect();
  expect(title.top).toBeGreaterThan(0);
  expect(title.bottom).toBeLessThan(innerHeight);
});

it.each(["Escape", "Back"])(
  "returns to the same Upcoming title after a delayed archive and %s",
  async (exit) => {
    await page.viewport(360, 800);
    let finish!: (cards: DiscoverCard[]) => void;
    const held = new Promise<DiscoverCard[]>((resolve) => {
      finish = resolve;
    });
    show(() => held);
    await document.fonts.ready;
    const title = link(53).element();
    title.scrollIntoView({ block: "center", behavior: "instant" });
    const top = title.getBoundingClientRect().top;
    await link(53).click();
    await expect.element(page.getByRole("dialog", { name: pick(53).title })).toBeVisible();
    finish(volumes(6));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (exit === "Escape") await userEvent.keyboard("{Escape}");
    else history.back();
    await expect.element(link(1), { timeout: 800 }).toBeVisible();
    await expect.element(link(53)).toHaveFocus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(Math.abs(title.getBoundingClientRect().top - top)).toBeLessThan(1);
  },
);

it.each([
  [360, 800],
  [800, 360],
  [1440, 900],
] as const)(
  "keeps wildcard actions still after Tab at %i × %i with double text",
  async (width, height) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = "200%";
    const wild = {
      ...pick(6),
      title: "Night crossing",
      wildcard: true,
      trailer: "https://example.invalid",
    };
    show(() => Promise.resolve([...volumes(5), wild]));
    const toggle = region().getByLabelText("Wildcard for variety. How was it picked?");
    await expect.element(toggle).toBeVisible();
    await document.fonts.ready;
    const card = region().getByRole("article").nth(5);
    const actions = card.getByRole("button").all();
    expect(actions).toHaveLength(3);
    const offsets = () => {
      const top = card.element().getBoundingClientRect().top;
      return actions.map((action) => action.element().getBoundingClientRect().top - top);
    };
    button("Not interested in Night crossing").element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(toggle).toHaveFocus();
    const before = offsets();
    await userEvent.keyboard("{Enter}");
    await expect.element(card.getByText(/break ties/)).toBeVisible();
    expect(offsets()).toEqual(before);
    await expect.element(toggle).toHaveFocus();
  },
);

it("restores each list and service on Back without carrying them to another visit", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  const load = () => Promise.resolve(volumes(12));
  const upcoming = volumes(10).map((card, i) => ({
    ...pick(card.id + 100),
    services: [i < 8 ? "Canal" : "Other"],
  }));
  function visit(entry: string, choices = upcoming) {
    flushSync(() => {
      root.render(
        <EntryMemory entry={entry}>
          {entry === "away" ? (
            <h1>Library</h1>
          ) : (
            <DiscoverPage
              data={{ ...data, upcoming: choices }}
              loadArchive={load}
              add={vi.fn<AddPick>()}
              dismiss={vi.fn()}
            />
          )}
        </EntryMemory>,
      );
    });
  }
  visit("first");
  await more().click();
  const service = page.getByRole("combobox", { name: "Streaming service" });
  await service.selectOptions("Canal");
  await button("Show more upcoming titles").click();
  await expect.element(link(108)).toBeVisible();
  visit("away");
  visit("first");
  await expect.element(link(1)).toBeVisible();
  expect.soft(region().getByRole("article").elements()).toHaveLength(12);
  expect.soft(service.element()).toHaveValue("Canal");
  expect.soft(link(108).query()).not.toBeNull();
  expect.soft(link(109).query()).toBeNull();
  visit("away");
  visit("second");
  await expect.element(link(1)).toBeVisible();
  expect(region().getByRole("article").elements()).toHaveLength(6);
  expect(service.element()).toHaveValue("");
  expect(link(107).query()).toBeNull();
  visit("away");
  visit("first", upcoming.slice(8));
  expect(service.element()).toHaveValue("");
  await expect.element(link(109)).toBeVisible();
});

it("keeps both credits readable below Upcoming with a dismissal still open", async () => {
  await page.viewport(1024, 768);
  show(() => Promise.resolve([]));
  await document.fonts.ready;
  await button("Not interested in Volume 55").click();
  await expect.element(page.getByText("Volume 55 hidden")).toBeVisible();
  window.scrollTo(0, document.documentElement.scrollHeight);
  const credits = page.getByRole("region", { name: "Credits" });
  const paragraphs = credits.element().querySelectorAll("p");
  expect(paragraphs).toHaveLength(2);
  for (const paragraph of paragraphs) {
    const text = document.createRange();
    text.selectNodeContents(paragraph);
    const last = Array.from(text.getClientRects()).at(-1);
    if (!last) throw Error("Missing credit text");
    for (let x = last.left + 2; x < last.right; x += 8) {
      expect(paragraph.contains(document.elementFromPoint(x, last.top + last.height / 2))).toBe(
        true,
      );
    }
  }
});

it.each([
  [360, 800, 200],
  [800, 360, 100],
] as const)(
  "brings Retry archive above the tabs on keyboard arrival at %i × %i",
  async (width, height, size) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = String(size) + "%";
    show(() => Promise.reject(new Error("Offline")));
    const retry = button("Retry archive");
    await expect.element(retry).toBeVisible();
    await document.fonts.ready;
    const title = region().getByRole("heading").element();
    if (!(title instanceof HTMLElement)) throw Error("Missing archive title");
    title.focus();
    window.scrollBy(0, retry.element().getBoundingClientRect().bottom - innerHeight + 1);
    await userEvent.tab();
    await expect.element(retry).toHaveFocus();
    const dock = page.getByRole("navigation").element().getBoundingClientRect();
    const rect = retry.element().getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(dock.top);
  },
);

it("tops up a category from earlier seasons without moving For You or counting archive clicks as seasonal", async () => {
  const bonus: DiscoverCard = { ...pick(80), themes: ["Ecchi"], localFill: true };
  const older: DiscoverCard = { ...pick(81), themes: ["Ecchi"], archiveIssue: "older" };
  const load = vi.fn().mockResolvedValue([older, pick(82)]);
  const { update, onRoster, onView, archiveView } = show(load, undefined, [bonus]);
  await expect.element(link(81)).toBeInTheDocument();
  expect(link(80).query()).toBeNull();
  await page.getByRole("tab", { name: "Ecchi" }).click();
  const panel = page.getByRole("tabpanel");
  await expect.element(panel.getByText("From earlier seasons")).toBeVisible();
  await expect.element(panel.getByRole("link", { name: "Volume 80" })).toBeVisible();
  expect(document.querySelectorAll("#pick-81")).toHaveLength(1);
  expect(onRoster).toHaveBeenCalledWith(
    "older",
    expect.objectContaining({
      ids: [81],
      section: "archive",
      spread: { theme: "Ecchi", page: 1 },
      filtered: true,
      limit: null,
      lead: false,
    }),
  );
  await link(81).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  expect(archiveView).toHaveBeenCalledWith(
    "older",
    expect.objectContaining({
      id: 81,
      position: 1,
      spread: { theme: "Ecchi", page: 1 },
      lead: false,
    }),
  );
  expect(onView).not.toHaveBeenCalledWith(expect.objectContaining({ id: 81 }));
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  update([180], [81]);
  await expect.element(panel.getByText("No Ecchi picks right now.")).toBeVisible();
  expect(onRoster).toHaveBeenCalledWith(
    "older",
    expect.objectContaining({
      ids: [],
      section: "archive",
      spread: { theme: "Ecchi", page: 1 },
      kind: "revised",
    }),
  );
  await page.getByRole("tab", { name: "For You" }).click();
  await expect.element(link(51)).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(1);
});

it("reserves a supplement's show against archive duplicates and keeps it out of For You", async () => {
  const bonus: DiscoverCard = { ...pick(91), themes: ["Drama"], localFill: true };
  show(() => Promise.resolve([{ ...pick(92), tmdbId: bonus.tmdbId }, pick(93)]), undefined, [
    bonus,
  ]);
  await expect.element(link(93)).toBeInTheDocument();
  expect(link(92).query()).toBeNull();
  expect(link(91).query()).toBeNull();
});

it("counts a visited empty category when only upcoming and sequel cards were published", async () => {
  const { onRoster } = show(() => Promise.resolve([]), undefined, [], { ...data, picks: [] });
  await page.getByRole("tab", { name: "Sports" }).click();
  await expect.element(page.getByText("No Sports picks right now.")).toBeVisible();
  expect(onRoster).toHaveBeenCalledWith(
    "issue",
    expect.objectContaining({
      ids: [],
      section: "picks",
      spread: { theme: "Sports", page: 1 },
    }),
  );
});

it("keeps the open earlier release with its category neighbors during a delayed hide", async () => {
  const bonus: DiscoverCard = { ...pick(80), themes: ["Ecchi"], localFill: true };
  const older: DiscoverCard = { ...pick(81), themes: ["Ecchi"] };
  const { update } = show(() => Promise.resolve([older, pick(82)]), undefined, [bonus]);
  await expect.element(link(81)).toBeInTheDocument();
  await page.getByRole("tab", { name: "Ecchi" }).click();
  await link(81).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  update([], [81]);
  await expect.element(page.getByText("Hidden from Discover")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link(80), { timeout: 1200 }).toHaveFocus();
});

it("keeps the archive heading reachable after every remaining match moves into a category", async () => {
  const older: DiscoverCard = { ...pick(81), themes: ["Ecchi"] };
  const { update } = show(() => Promise.resolve([older, pick(82)]));
  await expect.element(link(81)).toBeInTheDocument();
  await page.getByRole("tab", { name: "Ecchi" }).click();
  const heading = region().getByRole("heading", { name: "From the archives" });
  heading.element().focus();
  update([], [82]);
  await expect.element(heading, { timeout: 800 }).toHaveFocus();
  await expect
    .element(region().getByRole("status"))
    .toHaveTextContent("Earlier picks are shown above.");
});
