import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import display from "@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2?url";
import { Shell } from "./ui/shell";
import { getRouter } from "./router";
import "./ui/tokens.css";

const { loadChapter } = vi.hoisted(() => ({
  loadChapter: vi.fn<() => Promise<void>>(() => Promise.reject(new Error("Offline"))),
}));

vi.mock("./routeTree.gen", () => {
  const root = createRootRoute({
    component: () => (
      <Shell path="/" date="2026-12-14">
        <Outlet />
      </Shell>
    ),
  });
  const offline = createRoute({
    getParentRoute: () => root,
    path: "/",
    loader: loadChapter,
    component: () => <div style={{ height: "200vh" }}>Back online</div>,
    shouldReload: ({ cause }) => cause === "enter",
  });
  return { routeTree: root.addChildren([offline]) };
});

const retry = page.getByRole("button", { name: "Retry chapter" });
it.each([
  [320, 568, "initial focus"],
  [800, 360, "initial focus"],
  [1024, 420, "initial focus"],
  [844, 390, "rounding"],
  [844, 390, "two pixels"],
  [320, 568, "Shift+Tab"],
  [320, 568, "manual scroll"],
] as const)(
  "keeps the reader's place at %i × %i when the recovery font loads after %s",
  async (width, height, action) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    const root = createRoot(host);
    const previous = document.documentElement.style.fontSize;
    const query = `?retry-font=${crypto.randomUUID()}`;
    async function gate(method: "PUT" | "DELETE") {
      const response = await fetch("/font-gate" + query, { method });
      expect(response.status).toBe(204);
    }
    const font = new FontFace("Delayed print", `url("${display}${query}")`, {
      display: "swap",
    });
    await gate("PUT");
    try {
      document.fonts.add(font);
      void font.load();
      host.style.setProperty("--display", '"Delayed print", sans-serif');
      document.body.append(host);
      document.documentElement.style.fontSize = "200%";
      const router = getRouter();
      router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
      let focusedAt = 0;
      host.addEventListener(
        "focusin",
        () => {
          focusedAt = window.scrollY;
        },
        { once: true },
      );
      root.render(<RouterProvider router={router} />);
      await expect.element(retry).toHaveFocus();
      expect(font.status).toBe("loading");
      if (action === "Shift+Tab") await userEvent.tab({ shift: true });
      if (action === "rounding") window.scrollBy(0, -1);
      if (action === "two pixels") {
        window.scrollTo(0, focusedAt - 2);
        expect(window.scrollY).toBe(focusedAt - 2);
      }
      if (action === "manual scroll") window.scrollTo(0, 0);
      await gate("DELETE");
      await font.loaded;
      await document.fonts.ready;
      if (action === "manual scroll" || action === "Shift+Tab") {
        if (action === "Shift+Tab")
          await expect.element(page.getByRole("link", { name: "Search" })).toHaveFocus();
        expect(window.scrollY).toBe(0);
      } else {
        await expect.element(retry).toHaveFocus();
        const button = retry.element();
        const rect = button.getBoundingClientRect();
        const dock = page.getByRole("complementary").element().getBoundingClientRect();
        const edge = dock.top > 0 ? dock.top : innerHeight;
        const style = getComputedStyle(button);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        expect.soft(rect.bottom + ring).toBeLessThanOrEqual(edge);
        expect.soft(parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
        expect.soft(style.outlineColor).toBe(style.color);
      }
    } finally {
      await gate("DELETE");
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = previous;
      document.fonts.delete(font);
      window.scrollTo(0, 0);
    }
  },
);

it.each([
  [360, 640, "/", false],
  [800, 360, "/", false],
  [360, 800, "/#content", true],
] as const)(
  "keeps Search visible through a retry at %i × %i on %s",
  async (width, height, url, success) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    const root = createRoot(host);
    const previous = document.documentElement.style.fontSize;
    document.body.append(host);
    document.documentElement.style.fontSize = "200%";
    try {
      const router = getRouter();
      router.update({ history: createMemoryHistory({ initialEntries: [url] }) });
      root.render(<RouterProvider router={router} />);
      await expect.element(retry).toHaveFocus();
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      let settle!: () => void;
      loadChapter.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = success
              ? resolve
              : () => {
                  reject(new Error("Still offline"));
                };
          }),
      );
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByRole("button", { name: "Retrying…" })).toBeDisabled();
      await userEvent.tab({ shift: true });
      const search = page.getByRole("link", { name: "Search" });
      await expect.element(search).toHaveFocus();
      const position = window.scrollY;
      settle();
      if (success) await expect.element(page.getByText("Back online")).toBeVisible();
      else await expect.element(retry).toBeEnabled();
      expect(router.state.location.href).toBe(url);
      await new Promise(requestAnimationFrame);
      await expect.element(search).toHaveFocus();
      const link = search.element();
      const style = getComputedStyle(link);
      const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      expect(link.getBoundingClientRect().top).toBeGreaterThanOrEqual(ring);
      expect(window.scrollY).toBe(position);
    } finally {
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = previous;
      window.scrollTo(0, 0);
    }
  },
);

it.each([
  "Unable to preload CSS for /assets/search-CprsbtfS.css",
  "Failed to fetch dynamically imported module: https://example.test/assets/search-Clil6pUu.js",
  "error loading dynamically imported module: https://example.test/assets/search-Clil6pUu.js",
  "Importing a module script failed.",
])("offers a deliberate app reload for %s", async (message) => {
  await page.viewport(360, 800);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    loadChapter.mockRejectedValueOnce(new Error(message));
    const router = getRouter();
    router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
    root.render(<RouterProvider router={router} />);
    const reload = page.getByRole("button", { name: "Reload app" });
    await expect.element(reload, { timeout: 800 }).toHaveFocus();
    expect(page.getByRole("alert").element().textContent).not.toContain(message);
    expect(retry.query()).toBeNull();
    await userEvent.tab({ shift: true });
    await expect.element(page.getByRole("link", { name: "Search" })).toHaveFocus();
  } finally {
    root.unmount();
    host.remove();
    window.scrollTo(0, 0);
  }
});

it("returns a successful chapter retry to the chapter heading above the dock", async () => {
  await page.viewport(800, 360);
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = document.documentElement.style.fontSize;
  document.body.append(host);
  document.documentElement.style.fontSize = "200%";
  try {
    const router = getRouter();
    router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
    root.render(<RouterProvider router={router} />);
    await expect.element(retry).toHaveFocus();
    loadChapter.mockResolvedValueOnce();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Back online")).toBeVisible();
    const title = page.getByRole("heading", { name: "Up Next" });
    await expect.element(title, { timeout: 750 }).toHaveFocus();
    const box = title.element().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(
      page.getByRole("navigation").element().getBoundingClientRect().top,
    );
  } finally {
    root.unmount();
    host.remove();
    document.documentElement.style.fontSize = previous;
    window.scrollTo(0, 0);
  }
});

it.each(["Retry", "Search", "manual scroll"])(
  "respects %s when chapter recovery rotates at double text",
  async (action) => {
    await page.viewport(360, 800);
    const host = document.createElement("div");
    const root = createRoot(host);
    const previous = document.documentElement.style.fontSize;
    document.body.append(host);
    document.documentElement.style.fontSize = "200%";
    try {
      const router = getRouter();
      router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
      root.render(<RouterProvider router={router} />);
      await expect.element(retry).toHaveFocus();
      await document.fonts.ready;
      const button = retry.element();
      const visible = () => {
        const box = button.getBoundingClientRect();
        return [box.top + 1, box.top + box.height / 2, box.bottom - 1].every((y) =>
          button.contains(document.elementFromPoint(box.left + box.width / 2, y)),
        );
      };
      expect(visible()).toBe(true);
      if (action === "Search") await userEvent.tab({ shift: true });
      await page.viewport(800, 360);
      if (action === "Search") {
        await new Promise(requestAnimationFrame);
        await expect.element(page.getByRole("link", { name: "Search" })).toHaveFocus();
        expect(window.scrollY).toBe(0);
        return;
      }
      await expect.poll(visible, { timeout: 800 }).toBe(true);
      if (action === "manual scroll") {
        window.scrollTo({ top: 0, behavior: "instant" });
        expect(visible()).toBe(false);
        await page.viewport(800, 320);
        await new Promise(requestAnimationFrame);
        expect(window.scrollY).toBe(0);
      } else {
        await page.viewport(360, 800);
        // Let the browser deliver the portrait resize before turning again.
        await new Promise(requestAnimationFrame);
        expect(visible()).toBe(true);
        await page.viewport(800, 360);
        await expect.poll(visible, { timeout: 800 }).toBe(true);
      }
      expect(button).toHaveFocus();
    } finally {
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = previous;
      window.scrollTo(0, 0);
    }
  },
);
