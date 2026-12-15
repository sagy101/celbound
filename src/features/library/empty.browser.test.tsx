import display from "@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2?url";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount } from "../show/components/catalog-fixture";
import { Library } from "./Library";
import "../../ui/tokens.css";

it.each(["stay", "scroll", "leave", "wheel"])(
  "keeps the empty shelf keyboard position through a late heading when readers %s",
  async (action) => {
    await page.viewport(360, 800);
    const query = "?retry-font=" + crypto.randomUUID();
    const gate = (method: "PUT" | "DELETE") => fetch("/font-gate" + query, { method });
    const font = new FontFace("Shelf", `url("${display}${query}")`, { display: "swap" });
    const html = document.documentElement;
    const previous = html.style.cssText;
    await gate("PUT");
    document.fonts.add(font);
    void font.load();
    html.style.fontSize = "200%";
    html.style.setProperty("--display", "Shelf, sans-serif");
    const cleanup = mount(
      <Shell path="/library" date="2026-12-15">
        <Library shows={[]} />
      </Shell>,
    );
    try {
      const search = page.getByRole("link", { name: "Search" });
      const find = page.getByRole("link", { name: "Find a show" });
      search.element().focus();
      await userEvent.tab();
      await expect.element(find).toHaveFocus();
      expect(font.status).toBe("loading");
      if (action === "leave") await userEvent.tab({ shift: true });
      if (action === "wheel") {
        document.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
        window.scrollBy(0, -1);
      }
      if (action === "scroll") {
        expect(window.scrollY).toBeGreaterThan(2);
        window.scrollTo(0, 0);
      }
      const position = window.scrollY;
      await gate("DELETE");
      await font.loaded;
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      await expect.element(action === "leave" ? search : find).toHaveFocus();
      if (action === "stay") {
        const bounds = find.element().getBoundingClientRect();
        const tabs = page.getByRole("complementary").element().getBoundingClientRect();
        expect(bounds.bottom + 6).toBeLessThanOrEqual(tabs.top);
      } else expect(window.scrollY).toBe(position);
    } finally {
      await gate("DELETE");
      cleanup();
      html.style.cssText = previous;
      document.fonts.delete(font);
      window.scrollTo(0, 0);
    }
  },
);
