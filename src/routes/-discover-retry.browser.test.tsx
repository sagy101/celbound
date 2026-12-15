import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../ui/shell";
import { Route } from "./discover";
import "../ui/tokens.css";

const { discover } = vi.hoisted(() => ({ discover: vi.fn<() => Promise<void>>() }));
vi.mock("../features/discover/commands", () => ({
  discover: async () => {
    await discover();
    return { season: "Winter", nextSeason: "Spring", sequels: [], picks: [], upcoming: [] };
  },
  archive: () => Promise.resolve([]),
}));
vi.mock("../features/preview/command", () => ({ readDetails: vi.fn(), readRating: vi.fn() }));
vi.mock("../features/streaming/commands", () => ({ whereToWatch: vi.fn() }));

function expectCreditsWithoutLookup() {
  const credits = page.getByRole("region", { name: "Credits" });
  expect(credits.getByRole("img", { name: "TMDB" }).element()).toBeVisible();
  expect(credits.getByText(/not endorsed or certified by TMDB/).element()).toBeVisible();
  expect(credits.getByText(/Open the TV listing/).all()).toHaveLength(0);
}

it.each([
  ["success", 360, 640, 200],
  ["failure", 360, 640, 200],
  ["success", 800, 360, 200],
  ["failure", 800, 360, 200],
  ["success", 640, 320, 200],
  ["failure", 568, 320, 200],
  ["success", 800, 286, 200],
  ["success", 800, 286, 150],
  ["success", 896, 286, 200],
  ["success", 940, 286, 200],
  ["leave before success", 360, 640, 200],
  ["leave before failure", 360, 640, 200],
  ["mouse", 360, 640, 200],
] as const)(
  "keeps the Discover retry focus with the reader on %s at %i × %i with %i percent text",
  async (action, width, height, size) => {
    await page.viewport(width, height);
    const Discover = Route.options.component;
    if (!Discover) throw Error("Missing Discover route");
    const loader = vi.spyOn(Route, "useLoaderData").mockReturnValue({
      revision: [action, width, height, size].join("-"),
      eligibility: { tracked: [], dropped: [], dismissed: [] },
      spotlight:
        width > height
          ? {
              date: "2026-12-20",
              title: "The Long Railway to the Edge of the Sea",
              season: 4,
              episode: 29,
            }
          : null,
    });
    let finish!: () => void;
    const fails = action.endsWith("failure");
    const moves = action.startsWith("leave");
    const held = new Promise<void>((resolve, reject) => {
      finish = () => {
        if (fails) reject(Error("Still offline"));
        else resolve();
      };
    });
    discover.mockReset().mockRejectedValueOnce(Error("Offline")).mockReturnValueOnce(held);
    const host = document.createElement("div");
    const priorSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = String(size) + "%";
    document.body.append(host);
    const root = createRoot(host);
    const retry = page.getByRole("button", { name: "Try again" });
    const content = page.getByRole("main");
    const search = page.getByRole("link", { name: "Search" });
    const heading = page.getByRole("heading", { name: "For you this season" });
    try {
      root.render(
        <Shell path="/discover" date="2026-12-14">
          <Discover />
        </Shell>,
      );
      await expect.element(retry).toBeVisible();
      await document.fonts.ready;
      if (action === "mouse") await retry.click();
      else {
        retry.element().focus();
        await userEvent.keyboard("{Enter}");
      }
      await expect.element(page.getByRole("status")).toBeVisible();
      if (action === "mouse") expect(document.activeElement).toBe(document.body);
      else {
        await expect.element(content, { timeout: 500 }).toHaveFocus();
        const opening = page
          .getByRole("heading", { name: /Opening/ })
          .element()
          .getBoundingClientRect();
        expect(opening.top).toBeGreaterThanOrEqual(0);
        if (width > height) {
          const airing = page.getByText("The Long Railway to the Edge of the Sea").element();
          expect(airing.getBoundingClientRect().bottom).toBeLessThanOrEqual(
            page.getByRole("complementary").element().getBoundingClientRect().top,
          );
        }
        expect(opening.bottom).toBeLessThanOrEqual(
          page.getByRole("complementary").element().getBoundingClientRect().top,
        );
      }
      if (moves) {
        await userEvent.tab({ shift: true });
        await expect.element(search).toHaveFocus();
      }
      finish();
      const result = fails ? retry : heading;
      await expect.element(result).toBeVisible();
      expectCreditsWithoutLookup();
      if (!fails)
        expect(
          page.getByText("AniList lists services worldwide.", { exact: true }).element(),
        ).toBeVisible();
      if (action === "mouse") expect(document.activeElement).toBe(document.body);
      else {
        const target = moves ? search : result;
        await expect.element(target).toHaveFocus();
        const rect = target.element().getBoundingClientRect();
        const dock = page.getByRole("complementary").element().getBoundingClientRect();
        expect(rect.top).toBeGreaterThanOrEqual(6);
        expect(rect.bottom + 6).toBeLessThanOrEqual(dock.top);
      }
      expect(discover).toHaveBeenCalledTimes(2);
    } finally {
      root.unmount();
      host.remove();
      loader.mockRestore();
      document.documentElement.style.fontSize = priorSize;
      window.scrollTo(0, 0);
    }
  },
);

it("offers a way back to the Library without requesting or retrying disabled picks", async () => {
  const Discover = Route.options.component;
  if (!Discover) throw Error("Missing Discover route");
  const loader = vi.spyOn(Route, "useLoaderData").mockReturnValue(null);
  discover.mockReset();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(<Discover />);
    await expect.element(page.getByRole("heading", { name: "Picks are off" })).toBeVisible();
    expect(page.getByRole("link", { name: "Browse Library" }).element().getAttribute("href")).toBe(
      "/library",
    );
    expect(page.getByRole("button", { name: "Try again" }).all()).toHaveLength(0);
    expect(discover).not.toHaveBeenCalled();
    expectCreditsWithoutLookup();
  } finally {
    root.unmount();
    host.remove();
    loader.mockRestore();
  }
});
