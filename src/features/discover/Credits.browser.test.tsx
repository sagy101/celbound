import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverPage } from "./DiscoverPage";
import "../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

it.each([
  [360, 800, 100],
  [320, 568, 200],
  [800, 360, 200],
  [1440, 900, 100],
])(
  "keeps Discover credits readable at %i × %i with %i percent text",
  async (width, height, scale) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = String(scale) + "%";
    cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <DiscoverPage
          data={{ season: "Fall", nextSeason: "Winter", picks: [], sequels: [], upcoming: [] }}
          lookup={vi.fn()}
          add={vi.fn()}
          dismiss={vi.fn()}
        />
      </Shell>,
    );
    const credits = page.getByRole("region", { name: "Credits" });
    expect(credits.getByRole("heading", { name: "Credits" }).element()).toBeVisible();
    const logo = credits.getByRole("img", { name: "TMDB" });
    await expect.element(logo).toBeVisible();
    const image = logo.element();
    if (!(image instanceof HTMLImageElement)) throw Error("Missing TMDB logo");
    await image.decode();
    await expect
      .element(
        credits.getByText(
          "This product uses the TMDB API but is not endorsed or certified by TMDB.",
        ),
      )
      .toBeVisible();
    const guidance = credits.getByText(
      "AniList lists services worldwide. Open the TV listing for regional options from JustWatch via TMDB.",
    );
    await expect.element(guidance).toBeVisible();
    await document.fonts.ready;
    window.scrollTo(0, document.documentElement.scrollHeight);
    const dock = page.getByRole("complementary").element().getBoundingClientRect();
    expect(guidance.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      dock.top > 0 ? dock.top : innerHeight,
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  },
);
