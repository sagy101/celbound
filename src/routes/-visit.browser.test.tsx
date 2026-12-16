import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { deferred } from "../tests/deferred";
import { Shell } from "../ui/shell";
import { Route } from "./index";
import "../ui/tokens.css";

const { visit, router } = vi.hoisted(() => ({
  visit: vi.fn<() => Promise<void>>(),
  router: vi.fn(),
}));
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useRouter: router,
  useRouterState: vi.fn().mockReturnValue("up-next-visit"),
}));
vi.mock("../features/up-next/commands", () => ({ recordVisit: visit }));
vi.mock("../features/show/undo-tab", () => ({ undoHeaders: vi.fn() }));

const retry = page.getByRole("button", { name: "Retry" });
const search = page.getByRole("link", { name: "Search" });
const saving = page.getByRole("status").getByText("Saving your visit…");
let cleanup: () => void;
const original = document.documentElement.style.fontSize;
beforeEach(() => {
  router.mockReturnValue({});
});
afterEach(() => {
  cleanup();
  document.documentElement.style.fontSize = original;
  vi.useRealTimers();
  vi.restoreAllMocks();
  visit.mockReset();
});

function render(needsVisit = true, strict = false) {
  const UpNext = Route.options.component;
  if (!UpNext) throw Error("Missing Up Next route");
  const feed = {
    needsVisit,
    catalogConfigured: false,
    empty: true,
    queue: [],
    arrivals: [],
    upcoming: [],
  };
  const loader = vi.spyOn(Route, "useLoaderData").mockReturnValue(feed);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  const open = () => {
    const route = (
      <Shell path="/" date="2026-12-15" openSettings={vi.fn()}>
        <UpNext />
      </Shell>
    );
    flushSync(() => {
      root.render(strict ? <StrictMode>{route}</StrictMode> : route);
    });
  };
  open();
  return {
    back: () => {
      flushSync(() => {
        root.render(null);
      });
      open();
    },
    refresh: () => {
      loader.mockReturnValue({ ...feed });
      open();
    },
  };
}

it("keeps an unsuccessful visit on explicit Retry during a background feed refresh", async () => {
  visit.mockRejectedValueOnce(Error("Offline")).mockResolvedValue();
  const { refresh } = render();
  await expect.element(retry).toBeVisible();
  refresh();
  expect(visit).toHaveBeenCalledTimes(1);
  await retry.click();
  await expect.element(retry).not.toBeInTheDocument();
  expect(visit).toHaveBeenCalledTimes(2);
});

it("restores a pending retry on Back and reports its failure before saving again", async () => {
  const held = deferred<undefined>();
  visit
    .mockRejectedValueOnce(Error("Offline"))
    .mockImplementationOnce(async () => {
      await held.promise;
      throw Error("Still offline");
    })
    .mockResolvedValue();
  const { back } = render();
  await retry.click();
  await expect.element(saving).toBeVisible();
  back();
  expect(visit).toHaveBeenCalledTimes(2);
  held.resolve(undefined);
  await expect.element(retry).toBeVisible();
  await retry.click();
  await expect.element(retry).not.toBeInTheDocument();
  expect(visit).toHaveBeenCalledTimes(3);
});

it("does not repeat a saved visit on Back but respects a fresh feed requesting a visit", async () => {
  const held = deferred<undefined>();
  visit
    .mockRejectedValueOnce(Error("Offline"))
    .mockReturnValueOnce(held.promise)
    .mockResolvedValue();
  const { back, refresh } = render();
  await retry.click();
  await expect.element(saving).toBeVisible();
  refresh();
  held.resolve(undefined);
  await expect.element(retry).not.toBeInTheDocument();
  back();
  expect(visit).toHaveBeenCalledTimes(2);
  refresh();
  expect(visit).toHaveBeenCalledTimes(3);
});

it("does not reuse yesterday’s pending visit after midnight or let it clear today’s save", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T23:59:56Z"));
  const old = deferred<undefined>();
  const now = deferred<undefined>();
  visit
    .mockImplementationOnce(async () => {
      await old.promise;
      throw Error("Old failure");
    })
    .mockReturnValue(now.promise);
  const { back, refresh } = render();
  vi.setSystemTime(new Date("2026-12-16T00:00:04Z"));
  refresh();
  expect(visit).toHaveBeenCalledTimes(2);
  old.resolve(undefined);
  await new Promise(requestAnimationFrame);
  expect(retry.all()).toHaveLength(0);
  back();
  expect(visit).toHaveBeenCalledTimes(2);
  now.resolve(undefined);
});

it("keeps today’s Retry visible after yesterday’s delayed success", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T23:59:56Z"));
  const old = deferred<undefined>();
  visit
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(Error("new failure"))
    .mockResolvedValue();
  const { refresh } = render();
  vi.setSystemTime(new Date("2026-12-16T00:00:04Z"));
  refresh();
  expect(visit).toHaveBeenCalledTimes(2);
  await expect.element(retry).toBeVisible();
  old.resolve(undefined);
  await new Promise(requestAnimationFrame);
  refresh();
  await new Promise(requestAnimationFrame);
  expect(visit).toHaveBeenCalledTimes(2);
  await expect.element(retry).toBeVisible();
  await retry.click();
  await expect.element(retry).not.toBeInTheDocument();
  expect(visit).toHaveBeenCalledTimes(3);
});

it("shares a pending first save only within the current session", () => {
  const held = deferred<undefined>();
  visit.mockReturnValue(held.promise);
  render();
  cleanup();
  render();
  expect(visit).toHaveBeenCalledTimes(1);
  cleanup();
  router.mockReturnValue({});
  render();
  expect(visit).toHaveBeenCalledTimes(2);
  held.resolve(undefined);
});

it.each([false, true])("keeps a normal start quiet with needsVisit=%s", async (needed) => {
  const first = deferred<undefined>();
  visit.mockReturnValue(first.promise);
  render(needed, true);
  await expect.element(page.getByText("Start your library")).toBeVisible();
  expect(visit).toHaveBeenCalledTimes(needed ? 1 : 0);
  expect(page.getByRole("status").all()).toHaveLength(0);
  expect(retry.all()).toHaveLength(0);
  first.resolve(undefined);
});

it.each([
  ["fail", 360, 800, 100],
  ["fail", 800, 360, 200],
  ["touch fail", 320, 568, 200],
  ["save", 1440, 900, 100],
  ["leave then save", 360, 800, 200],
  ["leave then fail", 360, 800, 200],
] as const)(
  "keeps visit Retry with the reader on %s at %i × %i, %i percent text",
  async (result, w, h, size) => {
    await page.viewport(w, h);
    document.documentElement.style.fontSize = String(size) + "%";
    const held = deferred<undefined>();
    const fails = result.endsWith("fail");
    visit
      .mockRejectedValueOnce(Error("Offline"))
      .mockImplementationOnce(async () => {
        await held.promise;
        if (fails) throw Error("Still offline");
      })
      .mockResolvedValue();
    render();
    await expect.element(retry).toBeVisible();
    await document.fonts.ready;
    const button = retry.element();
    if (!(button instanceof HTMLButtonElement)) throw Error("Missing visit Retry");
    button.focus();
    const origin = button.getBoundingClientRect();
    await userEvent.keyboard("{Enter>3/}");
    await expect.element(saving, { timeout: 500 }).toBeVisible();
    await expect.element(retry).toHaveFocus();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    const pending = button.getBoundingClientRect();
    expect(pending.height).toBeGreaterThanOrEqual(44);
    expect(pending.top).toBe(origin.top);
    expect(pending.left).toBe(origin.left);
    expect(
      document.elementFromPoint(pending.x + pending.width / 2, pending.y + pending.height / 2),
    ).toBe(button);
    button.click();
    expect(visit).toHaveBeenCalledTimes(2);
    const moved = result.startsWith("leave");
    const touch = { pointerId: 3, pointerType: "touch", isPrimary: true, bubbles: true };
    if (moved) await userEvent.tab({ shift: true });
    else if (result === "touch fail") button.dispatchEvent(new PointerEvent("pointerdown", touch));
    else await userEvent.keyboard("{Space>}");
    held.resolve(undefined);
    await expect.element(saving).not.toBeInTheDocument();
    if (fails)
      await expect
        .element(page.getByRole("alert").getByText("Couldn’t save your visit."), { timeout: 500 })
        .toBeVisible();
    else await expect.element(retry).not.toBeInTheDocument();
    const target = moved ? search : fails ? retry : page.getByRole("main");
    await expect.element(target).toHaveFocus();
    if (result === "touch fail")
      button.dispatchEvent(new PointerEvent("click", { ...touch, detail: 1 }));
    else if (!moved) await userEvent.keyboard("{/Space}");
    expect(visit).toHaveBeenCalledTimes(2);
    expect(document.documentElement.scrollWidth).toBe(innerWidth);
    if (fails && !moved) {
      if (result === "touch fail") await retry.click();
      else await userEvent.keyboard("{Enter}");
      await expect.element(retry).not.toBeInTheDocument();
      if (result !== "touch fail") await expect.element(page.getByRole("main")).toHaveFocus();
      expect(visit).toHaveBeenCalledTimes(3);
    }
  },
);
