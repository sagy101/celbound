import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouterState,
} from "@tanstack/react-router";
import { afterEach, expect, it } from "vitest";
import { cdp, page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { destinations } from "../../ui/destinations";
import { mount } from "../show/components/catalog-fixture";
import { pullPage, releasePage, turnPage } from "./chapter-motion";
import { Navigation } from "./Navigation";
import "../../ui/tokens.css";

function Issue() {
  const path = useRouterState({ select: (state) => state.resolvedLocation?.pathname ?? "/" });
  return (
    <Shell date="2026-12-16" path={path} shortcuts={<Navigation notice="" />}>
      <button>Watch</button>
    </Shell>
  );
}

const tab = (path: string) => {
  const link = document.querySelector<HTMLAnchorElement>('.mast nav a[href="' + path + '"]');
  if (!link) throw Error("Missing tab");
  return link;
};
const flag = () => document.querySelector(".chapter-bookmark");
const edge = (path: string) => parseFloat(getComputedStyle(tab(path), "::after").width) || 0;
function printShadow(path: string) {
  const label = tab(path).querySelector("span");
  if (!label) throw Error("Missing tab label");
  return getComputedStyle(label, "::before");
}
const position = () => {
  const rect = flag()?.getBoundingClientRect();
  if (!rect) throw Error("Missing bookmark");
  return { x: rect.x + rect.width / 2, y: rect.y };
};

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
async function issue(size: number, wait?: Promise<void>) {
  await page.viewport(360, 800);
  const old = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = String(size) + "%";
  const route = createRootRoute({ component: Issue });
  const children = destinations.map(({ href }) =>
    createRoute({
      getParentRoute: () => route,
      path: href,
      loader: () => (href === "/calendar" ? wait : undefined),
    }),
  );
  const router = createRouter({
    routeTree: route.addChildren(children),
    history: createMemoryHistory({ initialEntries: ["/library"] }),
  });
  const unmount = mount(<RouterProvider router={router} />);
  cleanup = () => {
    unmount();
    document.documentElement.style.fontSize = old;
  };
  await expect.element(page.getByRole("heading", { name: "Library" })).toBeVisible();
  await document.fonts.ready;
  for (const a of tab("/library").getAnimations({ subtree: true })) a.finish();
  return router;
}

function tap(link: HTMLAnchorElement) {
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}
async function arrive(path: string) {
  const link = tab(path);
  const changed = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (link.contains(flag())) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(link, { childList: true });
  });
  tap(link);
  await changed;
  for (const a of tab(path).getAnimations({ subtree: true })) {
    a.pause();
    a.currentTime = 65;
  }
}
it.each([100, 200])(
  "carries the flag across the printed page while Watch stays put at %i percent",
  async (size) => {
    await issue(size);
    const button = page.getByRole("button", { name: "Watch" }).element();
    const watch = button.getBoundingClientRect();
    const from = position();
    await arrive("/discover");
    const middle = position();
    expect.soft(edge("/discover")).toBeGreaterThan(8);
    // The fold should cross the reading area, beyond the narrow illustrated edge.
    const shadow = printShadow("/discover");
    expect(parseFloat(shadow.width)).toBeGreaterThanOrEqual(innerWidth);
    expect(parseFloat(shadow.translate)).toBeGreaterThan(0);
    expect(parseFloat(shadow.translate)).toBeLessThan(50);
    expect(shadow.pointerEvents).toBe("none");
    expect
      .soft(parseFloat(getComputedStyle(tab("/discover"), "::after").translate))
      .toBeGreaterThan(0);
    expect(button.getBoundingClientRect()).toEqual(watch);
    expect(document.elementFromPoint(watch.x + 8, watch.y + 8)).toBe(button);
    for (const a of tab("/discover").getAnimations({ subtree: true })) a.finish();
    await new Promise(requestAnimationFrame);
    const to = position();
    expect(middle.x).toBeGreaterThan(Math.min(from.x, to.x) + 4);
    expect(middle.x).toBeLessThan(Math.max(from.x, to.x) - 4);
    if (size === 200) {
      expect(middle.y).toBeGreaterThan(from.y + 4);
      expect(middle.y).toBeLessThan(to.y - 4);
    }
    await expect.poll(() => edge("/discover")).toBe(0);
    expect(printShadow("/discover").content).toBe("none");
  },
);
it("reverses at the moving bookmark and leaves no fold after Back or a superseded request", async () => {
  let release!: () => void;
  const router = await issue(
    100,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  tap(tab("/calendar"));
  await expect.element(page.getByRole("status")).toHaveTextContent("Opening Calendar…");
  expect(edge("/calendar")).toBe(0);
  await arrive("/discover");
  release();
  const moving = position();
  await arrive("/library");
  expect(edge("/discover")).toBe(0);
  expect(edge("/library")).toBeGreaterThan(8);
  expect(parseFloat(printShadow("/library").translate)).toBeLessThan(0);
  expect(parseFloat(getComputedStyle(tab("/library"), "::after").translate)).toBeLessThan(0);
  for (const a of tab("/library").getAnimations({ subtree: true })) a.currentTime = 0;
  expect(position().x).toBeCloseTo(moving.x, 0);
  router.history.back();
  await expect.element(page.getByRole("heading", { name: "Discover" })).toBeVisible();
  expect(document.querySelector(".mast [data-leaf]")).toBeNull();
});
it("clears the fold before the reader presses a command", async () => {
  await issue(100);
  await arrive("/discover");
  expect(edge("/discover")).toBeGreaterThan(8);
  const watch = page.getByRole("button", { name: "Watch" }).element();
  watch.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expect(edge("/discover")).toBe(0);
  expect(document.querySelector(".mast [data-leaf]")).toBeNull();
});
it("keeps a static current tab with reduced motion", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    await issue(100);
    await arrive("/discover");
    expect(tab("/discover").getAttribute("aria-current")).toBe("page");
    expect(flag()?.getAnimations()).toHaveLength(0);
    expect(document.querySelector(".mast [data-leaf]")).toBeNull();
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it.each(["Save Data", "2 GB of memory"])(
  "keeps the selected chapter still with %s",
  async (policy) => {
    await issue(100);
    if (policy === "Save Data")
      await cdp().send("Emulation.setDataSaverOverride", { dataSaverEnabled: true });
    else Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 2 });
    try {
      await arrive("/discover");
      expect(tab("/discover").getAttribute("aria-current")).toBe("page");
      expect.soft(printShadow("/discover").content).toBe("none");
      expect.soft(flag()?.getAnimations()).toHaveLength(0);
      expect(document.querySelector(".appbar > div")?.getAnimations()).toHaveLength(0);
    } finally {
      if (policy === "Save Data") await cdp().send("Emulation.setDataSaverOverride", {});
      else Reflect.deleteProperty(navigator, "deviceMemory");
    }
  },
);

it.each(["start", "arrival"])(
  "skips the fold when Save Data is on at %s of a delayed turn",
  async (phase) => {
    let release!: () => void;
    await issue(
      100,
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const browser = cdp();
    try {
      await browser.send("Emulation.setDataSaverOverride", { dataSaverEnabled: phase === "start" });
      tap(tab("/calendar"));
      await expect.element(page.getByRole("status")).toHaveTextContent("Opening Calendar…");
      await browser.send("Emulation.setDataSaverOverride", {
        dataSaverEnabled: phase === "arrival",
      });
      release();
      await expect.element(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
      expect(printShadow("/calendar").content).toBe("none");
    } finally {
      release();
      await cdp().send("Emulation.setDataSaverOverride", {});
    }
  },
);

it.each(["arrival", "swipe return"])(
  "stops only the chapter motion when reduced motion starts during %s",
  async (phase) => {
    await issue(100);
    if (phase === "arrival") turnPage("/library", "/discover");
    else {
      pullPage(-60, 2);
      releasePage();
    }
    const title = document.querySelector(".appbar > div");
    if (!title) throw Error("Missing heading");
    const cuts = document.getAnimations().filter((a) => a.id === "chapter-cut");
    expect(cuts.length).toBeGreaterThan(0);
    for (const cut of cuts) cut.pause();
    const independent = title.animate([{ opacity: 0.8 }, { opacity: 1 }], 5000);
    try {
      await cdp().send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await expect
        .poll(() => cuts.every((a) => a.playState === "idle"), { timeout: 500 })
        .toBe(true);
      expect(independent.playState).toBe("running");
    } finally {
      independent.cancel();
      for (const cut of cuts) cut.cancel();
      await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);
