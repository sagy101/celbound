import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Story } from "./Story";
import "../../ui/tokens.css";

const play = page.getByRole("button", { name: "Play trailer" });
const close = page.getByRole("button", { name: "Close trailer" });
const external = page.getByRole("link", { name: "Watch on YouTube" });
const player = () => document.querySelector("iframe");
const url = "https://www.youtube.com/watch?v=DemoVideo00";
let cleanup: () => void;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openCatalog() {
  const replacement = "https://www.youtube.com/watch?v=DemoVideo01";
  let refresh: (trailer: string | null) => void = vi.fn();
  function Catalog() {
    const [trailer, setTrailer] = useState<string | null>(url);
    refresh = setTrailer;
    return (
      <Story id={4} title="Last Train" poster={null} trailer={trailer} close={vi.fn()}>
        <button>Plan series</button>
      </Story>
    );
  }
  cleanup = mount(<Catalog />);
  return async (source: string | null = replacement) => {
    refresh(source);
    if (source !== replacement) {
      await expect.element(external).not.toBeInTheDocument();
      return;
    }
    await expect.element(external).toHaveAttribute("href", replacement);
  };
}

it.each(["player", "external link"])(
  "requires a new press after the same release gets a different trailer with focus on the %s",
  async (target) => {
    await page.viewport(360, 800);
    const refresh = openCatalog();
    await play.click();
    await expect.poll(player, { timeout: 800 }).not.toBeNull();
    const frame = player();
    if (!frame) throw new Error("Missing player");
    const focused = target === "player" ? frame : external.element();
    focused.focus();
    expect(document.activeElement).toBe(focused);
    await refresh();
    await expect.poll(player, { timeout: 700 }).toBeNull();
    await expect.element(target === "player" ? play : external, { timeout: 700 }).toHaveFocus();
    await play.click();
    await expect.poll(() => player()?.src).toContain("/embed/DemoVideo01?");
  },
);

it.each(["Play", "Close"])(
  "does not start a replacement clip when Space was held on %s",
  async (action) => {
    await page.viewport(360, 800);
    const refresh = openCatalog();
    if (action === "Close") await play.click();
    const control = action === "Close" ? close : play;
    control.element().focus();
    await userEvent.keyboard("{Space>}");
    await refresh();
    await expect.element(play).toHaveFocus();
    await userEvent.keyboard("{/Space}");
    await new Promise(requestAnimationFrame);
    expect(player()).toBeNull();
    await userEvent.keyboard(" ");
    await expect.poll(() => player()?.src).toContain("/embed/DemoVideo01?");
  },
);

it("does not restart the same clip if it closed while Space was held on Close", async () => {
  await page.viewport(360, 800);
  openCatalog();
  await play.click();
  await expect.element(close).toHaveFocus();
  await userEvent.keyboard("{Space>}");
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(play).toHaveFocus();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await userEvent.keyboard("{/Space}");
  await new Promise(requestAnimationFrame);
  expect(player()).toBeNull();
  await userEvent.keyboard(" ");
  await expect.poll(player).not.toBeNull();
});

it("cancels a press on the original external link when the clip changes", async () => {
  await page.viewport(360, 800);
  const refresh = openCatalog();
  const link = external.element();
  const follow = vi.fn((event: Event) => {
    event.preventDefault();
  });
  link.addEventListener("click", follow);
  const tap = () =>
    link.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true }));
  const down = () => link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  down();
  await refresh();
  tap();
  expect(follow).not.toHaveBeenCalled();
  down();
  tap();
  expect(follow).toHaveBeenCalledOnce();
});

it.each(["player", "external link", "play", "another control"])(
  "keeps focus inside the story when the trailer disappears with focus on %s",
  async (target) => {
    await page.viewport(360, 800);
    const refresh = openCatalog();
    const plan = page.getByRole("button", { name: "Plan series" });
    const exit = page.getByRole("button", { name: "Close", exact: true });
    if (target === "player") {
      await play.click();
      await expect.poll(player).not.toBeNull();
      player()?.focus();
      expect(document.activeElement).toBe(player());
    } else {
      const control = target === "external link" ? external : target === "play" ? play : plan;
      control.element().focus();
      await expect.element(control).toHaveFocus();
    }
    await refresh(target === "external link" ? "https://example.org/removed" : null);
    await expect
      .element(target === "another control" ? plan : exit, { timeout: 700 })
      .toHaveFocus();
  },
);
