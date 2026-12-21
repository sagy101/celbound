import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { episode } from "./catalog-fixture";
import { SeasonGuide } from "./SeasonGuide";
import type { ShowAction } from "./show-actions";

const tick = () => page.getByRole("button", { name: /^Mark S01E01 (un)?watched$/ });
const touch = { bubbles: true, isPrimary: true, pointerType: "touch", pointerId: 3 };
let cleanup: () => void;
afterEach(() => {
  cleanup();
});

function guide() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  const save = vi.fn<(action: ShowAction, revision: number) => void>();
  function render(
    revision: number,
    watched: boolean,
    changedAt: string | null = null,
    rest = [episode(2)],
  ) {
    const first = episode(1, { watched, changedAt });
    flushSync(() => {
      root.render(
        <SeasonGuide
          seriesName="Morning Train"
          selected={1}
          select={vi.fn()}
          episodes={[first, ...rest]}
          next={watched ? undefined : first}
          today="2026-12-15"
          pending={false}
          run={(action) => {
            save(action, revision);
          }}
        />,
      );
    });
  }
  return { save, render };
}

for (const input of ["Space", "touch"]) {
  it.each([
    ["remote mark", [episode(2, { watched: true })]],
    ["correction", [episode(2, { changedAt: "2026-12-16" })]],
    ["added episode", [episode(2), episode(3)]],
    ["withdrawal", []],
    ["replacement", [episode(3)]],
    ["same appearance", [episode(2)]],
  ] as const)(
    "keeps a season " + input + " tied to its original episodes after %s",
    async (update, rest) => {
      const { save, render } = guide();
      const watched = input === "touch";
      const state = watched ? "watched" : "unwatched";
      const season = page.getByRole("button", { name: `Mark all ${state} · Season 1` });
      render(1, true);
      const button = season.element();
      button.focus();
      if (input === "Space") await userEvent.keyboard("{Space>}");
      else button.dispatchEvent(new PointerEvent("pointerdown", touch));

      render(2, true, null, [...rest]);
      if (input === "Space") await userEvent.keyboard("{/Space}");
      else button.dispatchEvent(new PointerEvent("click", { ...touch, detail: 1 }));

      const mark = { kind: "season", seasonNumber: 1, watched };
      if (update === "same appearance") expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
      else expect(save).not.toHaveBeenCalled();
      await expect.element(season).toHaveFocus();
      save.mockClear();
      if (input === "Space") await userEvent.keyboard(" ");
      else await season.click();
      expect(save).toHaveBeenCalledExactlyOnceWith(mark, 2);
    },
  );

  it.each(["watched", "unwatched", "correction", "same appearance"])(
    "keeps a held " + input + " tied to the original row and revision after %s",
    async (update) => {
      const { save, render } = guide();
      const watched = update === "watched";
      render(1, update === "unwatched");
      const button = tick().element();
      if (input === "Space") {
        button.focus();
        await userEvent.keyboard("{Space>}");
      } else button.dispatchEvent(new PointerEvent("pointerdown", touch));

      render(2, watched, update === "correction" ? "2026-12-15" : null);
      if (input === "Space") {
        await userEvent.keyboard("{/Space}");
        await expect.element(tick()).toHaveFocus();
      } else button.dispatchEvent(new PointerEvent("click", { ...touch, detail: 1 }));

      const mark = { kind: "episode", episodeId: 1, watched: !watched };
      if (update === "same appearance") expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
      else expect(save).not.toHaveBeenCalled();
      save.mockClear();
      if (input === "Space") await userEvent.keyboard(" ");
      else await tick().click();
      expect(save).toHaveBeenCalledExactlyOnceWith(mark, 2);
    },
  );
}

it("accepts assistive clicks and a single Enter activation on season actions", async () => {
  const { save, render } = guide();
  render(1, false);
  const button = page.getByRole("button", { name: "Mark all watched · Season 1" }).element();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing season action");
  const mark = { kind: "season", seasonNumber: 1, watched: true };
  button.click();
  expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
  save.mockClear();
  button.focus();
  await userEvent.keyboard("{Enter>2/}");
  expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
});

it("rejects interrupted row input and keeps assistive, Enter and Shift activation", async () => {
  const { save, render } = guide();
  render(1, false);
  const button = tick().element();
  const click = new PointerEvent("click", { ...touch, detail: 1 });
  button.dispatchEvent(new PointerEvent("pointerdown", touch));
  button.dispatchEvent(new PointerEvent("pointercancel", touch));
  button.dispatchEvent(click);
  button.dispatchEvent(new PointerEvent("pointerdown", touch));
  window.dispatchEvent(new Event("pagehide"));
  button.dispatchEvent(click);
  expect(save).not.toHaveBeenCalled();
  if (!(button instanceof HTMLButtonElement)) throw Error("Missing row button");
  button.click();
  const mark = { kind: "episode", episodeId: 1, watched: true };
  expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
  save.mockClear();
  button.focus();
  await userEvent.keyboard("{Enter>2/}");
  expect(save).toHaveBeenCalledExactlyOnceWith(mark, 1);
  save.mockClear();
  await tick().click({ modifiers: ["Shift"] });
  expect(save).toHaveBeenCalledExactlyOnceWith(
    { kind: "upTo", seasonNumber: 1, episodeNumber: 1 },
    1,
  );
});

it("keeps the original range revision while confirming across an identical refresh", async () => {
  const { save, render } = guide();
  render(1, false);
  await page.getByRole("button", { name: "Mark through… · Season 1" }).click();
  await page.getByRole("combobox", { name: "Last episode" }).selectOptions("S01E01");
  const through = page.getByRole("button", { name: "Mark through S01E01" });
  through.element().focus();
  await userEvent.keyboard("{Space>}");
  render(2, false);
  await userEvent.keyboard("{/Space}");
  expect(save).toHaveBeenCalledExactlyOnceWith(
    { kind: "upTo", seasonNumber: 1, episodeNumber: 1 },
    1,
  );
});

it("does not revive a held row after a visible watch and Undo", async () => {
  const { save, render } = guide();
  render(1, false);
  tick().element().focus();
  await userEvent.keyboard("{Space>}");
  render(2, true, "2026-12-15");
  render(3, false);
  await userEvent.keyboard("{/Space}");
  expect(save).not.toHaveBeenCalled();
});

it.each(["touch", "Space"])(
  "withdraws a held range %s when earlier progress changes and changes back",
  async (input) => {
    const { render, save } = guide();
    render(1, false);
    const open = page.getByRole("button", { name: "Mark through… · Season 1" });
    const chooser = page.getByRole("combobox", { name: "Last episode" });
    await open.click();
    await chooser.selectOptions("S01E02");
    const confirm = page.getByRole("button", { name: "Mark through S01E02" });
    const button = confirm.element();
    button.focus();
    if (input === "Space") await userEvent.keyboard("{Space>}");
    else button.dispatchEvent(new PointerEvent("pointerdown", touch));
    render(2, true, "2026-12-16");
    render(3, false);
    await expect.element(chooser, { timeout: 800 }).toHaveFocus();
    await expect.element(chooser).toHaveValue("");
    if (input === "Space") await userEvent.keyboard("{/Space}");
    else {
      await chooser.selectOptions("S01E02");
      confirm.element().dispatchEvent(new PointerEvent("click", { ...touch, detail: 1 }));
    }
    expect(save).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect.element(open, { timeout: 800 }).toHaveFocus();
  },
);
