import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { Shell } from "./shell";
import "./tokens.css";
it.each([
  [1440, 900],
  [1024, 520],
  [390, 844],
  [320, 640],
])("keeps every issue link legible and shows keyboard hints at %i", async (width, height) => {
  await page.viewport(width, height);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        <Shell path="/calendar" date="2026-12-13">
          <p>New issue</p>
        </Shell>,
      );
    });
    const nav = page.getByRole("navigation");
    const links = nav.getByRole("link").elements();
    expect(links).toHaveLength(4);
    for (const link of links) {
      const box = link.getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(height);
    }
    await expect
      .element(nav.getByRole("link", { name: "Calendar", exact: true }))
      .toHaveAttribute("aria-current", "page");
    expect(
      nav.getByRole("link", { name: "Library", exact: true }).element().getAttribute("title"),
    ).toContain("G then L");
    if (width >= 1024) {
      await expect.element(nav.getByText("G L")).toBeVisible();
    } else expect(links[1]?.querySelector("kbd")?.getClientRects()).toHaveLength(0);
    nav.getByRole("link", { name: "Library", exact: true }).element().focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(nav.getByRole("link", { name: "Discover", exact: true })).toHaveFocus();
  } finally {
    root.unmount();
    host.remove();
  }
});

it.each([320, 390, 1440])(
  "carries each chapter's ink into the header without covering Search at %i",
  async (width) => {
    await page.viewport(width, 844);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      const illustrations = new Set<string>();
      for (const path of ["/", "/library", "/discover", "/calendar"]) {
        flushSync(() => {
          root.render(
            <Shell path={path} date="2026-12-14">
              <p>Edition</p>
            </Shell>,
          );
        });
        await document.fonts.ready;
        const panel = host.querySelector(".appbar [aria-hidden=true]");
        const current = host.querySelector("nav [aria-current=page]");
        if (!panel || !current) throw Error("Missing chapter artwork");
        const art = getComputedStyle(panel);
        const print = getComputedStyle(current, "::before");
        expect(art.backgroundImage).toContain("issue-panels.webp");
        expect(art.backgroundPositionY).toEqual(print.backgroundPositionY);
        illustrations.add(art.backgroundPositionY);
        const search = page.getByRole("link", { name: "Search", exact: true }).element();
        const box = search.getBoundingClientRect();
        expect(
          search.contains(
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
          ),
        ).toBe(true);
        expect(host.scrollWidth).toBeLessThanOrEqual(width);
      }
      expect(illustrations.size).toBe(4);
    } finally {
      root.unmount();
      host.remove();
    }
  },
);

it.each([
  [390, 844],
  [1440, 900],
])(
  "pins a single bookmark to the current chapter on a quick return at %i px",
  async (width, height) => {
    await page.viewport(width, height);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const render = (path: string) => {
      flushSync(() => {
        root.render(
          <Shell path={path} date="2026-12-14">
            Week
          </Shell>,
        );
      });
    };
    const mark = (name: string) => {
      const current = page.getByRole("link", { name, exact: true }).element();
      const marks = host.querySelectorAll("nav .chapter-bookmark");
      expect(marks).toHaveLength(1);
      const flag = marks.item(0);
      expect(current.contains(flag)).toBe(true);
      expect(flag.getAttribute("aria-hidden")).toBe("true");
      const rect = flag.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(0);
      expect(
        current.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        ),
      ).toBe(true);
      return flag;
    };
    const browser = cdp();
    try {
      render("/library");
      await document.fonts.ready;
      render("/calendar");
      const animation = mark("Calendar").getAnimations()[0];
      if (!animation) throw Error("Missing bookmark arrival");
      animation.pause();
      animation.currentTime = 40;
      render("/library");
      mark("Library");
      render("/search");
      expect(host.querySelector("nav .chapter-bookmark")).toBeNull();
      await browser.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "prefers-reduced-motion", value: "reduce" },
          { name: "forced-colors", value: "active" },
        ],
      });
      render("/discover");
      const still = mark("Discover");
      expect(still.getAnimations()).toHaveLength(0);
      if (width < 1024) {
        const icons = host.querySelectorAll("nav svg");
        expect(getComputedStyle(icons.item(2)).color).toBe(getComputedStyle(icons.item(0)).color);
      }
      expect(getComputedStyle(still).backgroundColor).not.toEqual(
        getComputedStyle(still, "::after").backgroundColor,
      );
    } finally {
      await browser.send("Emulation.setEmulatedMedia", { features: [] });
      root.unmount();
      host.remove();
    }
  },
);
