import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

it("holds the bookmarked poster in place after its printed initials settle", async () => {
  await page.viewport(360, 800);
  const shows = Array.from({ length: 120 }, (_, i) => {
    const show = series("Winter Express " + String(i).padStart(3, "0"), { tmdbId: i + 1 });
    return { show, facts: showFacts(show, "2026-12-14") };
  });
  const cleanup = mount(
    <Shell path="/library" date="2026-12-14">
      <Library shows={shows} />
    </Shell>,
  );
  try {
    await document.fonts.ready;
    const link = page.getByRole("link", { name: /Winter Express 060/ }).element();
    window.scrollBy(0, link.getBoundingClientRect().top - 188);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const top = link.getBoundingClientRect().top;
    for (const name of ["Spines", "Posters"]) {
      // Use native activation so the driver never scrolls the toolbar into view.
      const control = page.getByRole("button", { name }).element();
      if (!(control instanceof HTMLButtonElement)) throw Error("Expected a layout switch");
      control.click();
      await new Promise(requestAnimationFrame);
      await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
      await new Promise(requestAnimationFrame);
    }
    expect(link.getAttribute("aria-current")).toBe("location");
    expect(Math.abs(link.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
  } finally {
    cleanup();
    window.scrollTo(0, 0);
  }
});
