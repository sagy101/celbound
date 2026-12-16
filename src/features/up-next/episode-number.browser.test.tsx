import { expect, it, onTestFinished, vi } from "vitest";
import { cdp, page } from "vitest/browser";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { ShowPage } from "../show/components/ShowPage";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";

it("reads each episode number once in Continue watching, Upcoming and the guide", async () => {
  const current = series("Train", {
    episodes: [episode(7), episode(8, { airDate: "2026-12-15" })],
  });
  const guide = series("Wharf", { episodes: [episode(9)] });
  onTestFinished(
    mount(
      <>
        <Home feed={makeFeed([current], "2026-12-14", null)} save={vi.fn()} restore={vi.fn()} />
        <ShowPage show={guide} onChange={vi.fn()} />
      </>,
    ),
  );
  const browser = cdp();
  const { frameTree } = await browser.send("Page.getFrameTree");
  const frameId = frameTree.childFrames?.find(({ frame }) => frame.url === location.href)?.frame.id;
  if (!frameId) throw Error("Missing reader frame");
  const { nodes } = await browser.send("Accessibility.getFullAXTree", { frameId });
  const labels: string[] = [];
  for (const node of nodes) {
    if (node.ignored || node.role?.value !== "StaticText" || typeof node.name?.value !== "string")
      continue;
    const name = node.name.value;
    if (/^(Episode [789]|EP|0?[789])$/.test(name)) labels.push(name);
  }
  expect(labels.sort()).toEqual(["Episode 7", "Episode 8", "Episode 9"]);
  await expect
    .element(page.getByRole("button", { name: "Mark Train season 1 episode 7 watched" }))
    .toBeEnabled();
  await expect.element(page.getByRole("button", { name: "Mark S01E09 watched" })).toBeEnabled();
});
