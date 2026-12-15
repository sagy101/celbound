import { expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import earthrise from "../motion-lab/art/earthrise.jpg";
import { mount, series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { LibraryCard } from "./LibraryCard";
import "../../ui/tokens.css";
import "./library.css";

function luminance(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const [r = 0, g = 0, b = 0] = Array.from(ctx.getImageData(x, y, 1, 1).data, (channel) => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it.each(["completed", "dropped", "watching"] as const)(
  "keeps both bookmark edges visible on a dark %s poster",
  async (status) => {
    await page.viewport(360, 800);
    const show = series("Earthrise", { tmdbId: 602, status });
    onTestFinished(
      mount(
        <ul className="library-grid" data-layout="Posters">
          <LibraryCard
            show={show}
            facts={showFacts(show, "2026-12-16")}
            marked
            mark={() => Promise.resolve()}
            editable={false}
            busy={false}
          />
        </ul>,
      ),
    );
    const book = page.getByRole("link");
    const art = new Image();
    art.src = earthrise;
    await art.decode();
    const fallback = book.element().querySelector(".show-print-type");
    if (!fallback) throw Error("Missing cover");
    fallback.replaceWith(art);
    const shot = new Image();
    shot.src = "data:image/png;base64," + (await book.screenshot({ save: false }));
    await shot.decode();
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw Error("Missing test canvas");
    ctx.drawImage(shot, 0, 0);

    // Sample the composed poster so a dark border disappearing into the art fails.
    const ribbon = getComputedStyle(book.element(), "::after");
    const x = Math.round(parseFloat(ribbon.left));
    const width = parseFloat(ribbon.width);
    const middle = x + width / 2;
    for (const direction of [-1, 1]) {
      const values = Array.from({ length: width / 2 + 2 }, (_, i) =>
        luminance(ctx, middle + direction * i, 10),
      );
      expect((Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)).toBeGreaterThanOrEqual(3);
    }
  },
);
