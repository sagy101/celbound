import { expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { series, mount } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

const date = "2026-12-15";

async function settle() {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
}

it("defers distant spine labels without moving a control at fractional or enlarged text", async () => {
  await page.viewport(720, 900);
  const root = document.documentElement;
  const size = root.style.fontSize;
  const shows = Array.from({ length: 144 }, (_, i) => {
    const name =
      "Train " +
      String(i).padStart(3, "0") +
      (i % 4 ? "" : " beyond the city to the last station in winter");
    const show = series(name, { tmdbId: i + 1 });
    return {
      show,
      facts: showFacts(show, date),
      spine: {
        watch: { id: i + 1, season: 1, episode: 2 },
        unwatch: i % 3 ? { id: 200 + i, season: 1, episode: 1 } : null,
      },
    };
  });
  const cleanup = mount(
    <Shell path="/library" date={date}>
      <Library
        shows={shows}
        actions={{
          save: () => Promise.reject(new Error("Unexpected save")),
          restore: () => Promise.reject(new Error("Unexpected restore")),
        }}
      />
    </Shell>,
  );
  onTestFinished(() => {
    root.style.fontSize = size;
    cleanup();
    window.scrollTo(0, 0);
  });
  await page.getByRole("button", { name: "Spines" }).click();
  await expect
    .element(page.getByRole("button", { name: /Watch S01E02 · Train 143/ }))
    .toBeInTheDocument();
  await document.fonts.ready;
  const controls = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-watch]"));
  const watch = controls[130];
  const label = watch?.querySelector("b");
  if (!watch || !label) throw Error("Missing Watch label");
  for (const scale of [131, 200, 100]) {
    window.scrollTo({ top: 0, behavior: "instant" });
    root.style.fontSize = String(scale) + "%";
    await settle();
    if (scale === 131) expect(label.checkVisibility({ contentVisibilityAuto: true })).toBe(false);
    const position = () => controls.map((b) => b.getBoundingClientRect().top + scrollY);
    const before = position();
    for (const index of [130, 64, 96, 4]) {
      const target = controls[index];
      if (!target) throw Error("Missing Watch action");
      target.scrollIntoView({ block: "center", behavior: "instant" });
      await settle();
      const code = target.querySelector("b");
      if (!code) throw Error("Missing episode");
      const b = code.getBoundingClientRect();
      expect(b.height).toBeGreaterThan(0);
      expect(
        target.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)),
      ).toBe(true);
    }
    expect(position()).toEqual(before);
  }
});
