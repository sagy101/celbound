import { expectCompactTargets } from "../../../tests/compact-target";
import { Shell } from "../../../ui/shell";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount, series, episode } from "./catalog-fixture";
import { ShowPage } from "./ShowPage";
import type { FinishChoice, VoteResult } from "../types";
import "../../../ui/tokens.css";

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
const completed = series("Summer Train", {
  tmdbStatus: "Ended",
  status: "completed",
  episodes: [episode(1, { watched: true, source: "manual" })],
});
const vote = { choice: null, revision: 0 };
const result = (choice: FinishChoice, revision: number): VoteResult => ({
  vote: { choice, revision },
  conflict: false,
});

it.each([360, 1440])(
  "supports keyboard voting, changing and clearing on a completed title at %i",
  async (width) => {
    await page.viewport(width, 844);
    const change = vi.fn();
    const save = vi
      .fn()
      .mockResolvedValueOnce(result("up", 1))
      .mockResolvedValueOnce(result("down", 2))
      .mockResolvedValueOnce(result(null, 3));
    cleanup = mount(<ShowPage show={completed} onChange={change} finish={{ vote, save }} />);
    const up = page.getByRole("button", { name: "More like this" });
    const down = page.getByRole("button", { name: "Less like this" });
    const group = page.getByRole("group", { name: "Rate this series" });
    expect(group.element().querySelectorAll("button")).toHaveLength(2);
    expectCompactTargets("More like this", "Less like this");
    await expect.element(up, { timeout: 500 }).toHaveAttribute("aria-pressed", "false");
    expect(save).not.toHaveBeenCalled();
    await document.fonts.ready;
    const before = up.element().getBoundingClientRect().top;
    const height = group.element().getBoundingClientRect().height;
    up.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(up).toHaveAttribute("aria-pressed", "true");
    await expect.element(up).toHaveFocus();
    expect(up.element().getBoundingClientRect().top).toBe(before);
    await up.hover({ timeout: 1200 });
    const style = getComputedStyle(up.element());
    expect(style.color).not.toEqual(style.backgroundColor);
    await down.click({ timeout: 1300 });
    await expect.element(down).toHaveAttribute("aria-pressed", "true");
    await expect.element(up).toHaveAttribute("aria-pressed", "false");
    expect(group.element().getBoundingClientRect().height).toBe(height);
    await expect.element(down).toHaveAccessibleDescription("Press again to clear");
    await expect.element(page.getByText("Press again to clear")).toBeVisible();
    await down.click({ timeout: 1300 });
    await expect.element(page.getByRole("status")).toHaveTextContent("Vote cleared");
    expect(up.element().getBoundingClientRect().top).toBe(before);
    expect(group.element().getBoundingClientRect().height).toBe(height);
    expect(group.element().querySelectorAll("button")).toHaveLength(2);
    await expect.element(down).toHaveAttribute("aria-pressed", "false");
    expect(save.mock.calls).toEqual([
      ["up", 0],
      ["down", 1],
      [null, 2],
    ]);
    expect(change).not.toHaveBeenCalled();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  },
);

it("keeps Undo independent of vote failure and retries exactly one pending change", async () => {
  let fail: (error: Error) => void = () => {
    throw Error("Missing pending vote");
  };
  const held = new Promise<VoteResult>((_resolve, reject) => {
    fail = reject;
  });
  const save = vi.fn().mockReturnValueOnce(held).mockResolvedValueOnce(result("down", 2));
  cleanup = mount(
    <ShowPage
      show={completed}
      onChange={vi.fn()}
      finish={{ vote: { choice: "up", revision: 1 }, save }}
    />,
  );
  const down = page.getByRole("button", { name: "Less like this" });
  await down.click({ timeout: 500 });
  await expect.element(page.getByRole("status")).toHaveTextContent("Saving vote…");
  down.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(save).toHaveBeenCalledOnce();
  fail(new Error("Network unavailable"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Couldn’t save your vote.");
  await expect
    .element(page.getByRole("button", { name: "More like this" }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.element(down).toHaveAttribute("aria-pressed", "true");
  expect(save.mock.calls).toEqual([
    ["down", 1],
    ["down", 1],
  ]);
});

it("omits voting on unfinished shows", async () => {
  cleanup = mount(
    <ShowPage show={series("Summer Train")} onChange={vi.fn()} finish={{ vote, save: vi.fn() }} />,
  );
  await expect
    .element(page.getByRole("button", { name: "More like this" }))
    .not.toBeInTheDocument();
});
it("displays a concurrent tab's saved choice instead of clobbering it", async () => {
  const save = vi.fn().mockResolvedValueOnce({ ...result("down", 4), conflict: true });
  cleanup = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote, save }} />);
  await page.getByRole("button", { name: "More like this" }).click({ timeout: 500 });
  await expect
    .element(page.getByRole("button", { name: "Less like this" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Vote changed in another tab. Showing the latest choice.");
  expect(save).toHaveBeenCalledOnce();
});

it.each(["waiting", "reduced motion", "moved focus", "scrolled", "already visible"])(
  "respects keyboard position after a delayed landscape vote conflict (%s)",
  async (scenario) => {
    await page.viewport(800, 360);
    let resolve: (outcome: VoteResult) => void = () => {
      throw Error("Missing pending vote");
    };
    const promise = new Promise<VoteResult>((done) => {
      resolve = done;
    });
    cleanup = mount(
      <Shell path="/show/7" date="2026-12-14">
        <ShowPage
          show={completed}
          onChange={vi.fn()}
          finish={{ vote: result("up", 1).vote, save: () => promise }}
        />
      </Shell>,
    );
    document.documentElement.style.fontSize = "200%";
    try {
      if (scenario === "reduced motion")
        await cdp().send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: "reduce" }],
        });
      await document.fonts.ready;
      const dock = page.getByRole("complementary").element().getBoundingClientRect().top;
      const down = page.getByRole("button", { name: "Less like this" }).element();
      const clear = page.getByRole("button", { name: "More like this" }).element();
      clear.focus();
      expect(document.activeElement).toBe(clear);
      const gap = scenario === "already visible" ? 80 : 12;
      window.scrollBy(0, clear.getBoundingClientRect().bottom - dock + gap);
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByText("Clearing vote…")).toBeVisible();
      if (scenario === "moved focus") await userEvent.tab();
      if (scenario === "scrolled") window.scrollBy(0, -100);
      const before = window.scrollY;
      resolve({ ...result("down", 2), conflict: true });
      await expect.element(page.getByText(/Vote changed in another tab/)).toBeVisible();
      expect(document.activeElement).toBe(scenario === "moved focus" ? down : clear);
      if (scenario !== "waiting" && scenario !== "reduced motion")
        expect(window.scrollY).toBe(before);
      if (scenario !== "moved focus" && scenario !== "scrolled") {
        const box = clear.getBoundingClientRect();
        expect(box.bottom + 6).toBeLessThanOrEqual(dock);
        expect(box.top).toBeGreaterThanOrEqual(6);
      }
    } finally {
      document.documentElement.style.removeProperty("font-size");
      if (scenario === "reduced motion")
        await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    }
  },
);

it("ignores held Enter after saving while a separate press can still clear", async () => {
  const save = vi
    .fn()
    .mockResolvedValueOnce(result("up", 1))
    .mockResolvedValueOnce(result(null, 2));
  cleanup = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote, save }} />);
  const up = page.getByRole("button", { name: "More like this" });
  up.element().focus();
  await userEvent.keyboard("{Enter>3/}");
  expect(save.mock.calls).toEqual([["up", 0]]);
  await expect.element(up, { timeout: 1000 }).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{Enter}");
  await expect.element(up, { timeout: 1000 }).toHaveAttribute("aria-pressed", "false");
  expect(save.mock.calls).toEqual([
    ["up", 0],
    [null, 1],
  ]);
});

it("retires stale Retry after a refresh brings in another tab's vote", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(result("up", 3));
  function RefreshedShow() {
    const [latest, setLatest] = useState(result(null, 0).vote);
    return (
      <>
        <button
          onClick={() => {
            setLatest(result("down", 2).vote);
          }}
        >
          Refresh ballot
        </button>
        <ShowPage show={completed} onChange={vi.fn()} finish={{ vote: latest, save }} />
      </>
    );
  }
  cleanup = mount(<RefreshedShow />);
  const up = page.getByRole("button", { name: "More like this" });
  await up.click();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect.element(retry).toBeVisible();
  await page.getByRole("button", { name: "Refresh ballot" }).click();
  await expect
    .element(page.getByRole("button", { name: "Less like this" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(retry, { timeout: 500 }).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Vote changed in another tab. Showing the latest choice.");
  expect(save.mock.calls).toEqual([["up", 0]]);
  await up.click();
  expect(save.mock.calls).toEqual([
    ["up", 0],
    ["up", 2],
  ]);
});

it.each(["completed", "failed", "moved", "away", "late"])(
  "keeps a final episode keyboard handoff safe when %s",
  async (scenario) => {
    let release: () => void = () => {
      throw Error("Missing save");
    };
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = vi.fn();
    const starting = series("Summer Train", { tmdbStatus: "Ended", episodes: [episode(1)] });
    function FinalEpisode() {
      const [done, setDone] = useState(false);
      const [away, setAway] = useState(false);
      if (away) return <a href="/library">Library</a>;
      return (
        <>
          <button
            onClick={() => {
              setAway(true);
            }}
          >
            Leave show
          </button>
          <ShowPage
            show={done ? completed : starting}
            finish={{ vote, save }}
            onChange={async () => {
              await held;
              if (scenario === "failed") throw Error("Watch save failed");
              if (scenario === "late")
                window.setTimeout(() => {
                  setDone(true);
                }, 100);
              else setDone(true);
              return { undoToken: "receipt" };
            }}
          />
        </>
      );
    }
    cleanup = mount(<FinalEpisode />);
    const mark = page.getByRole("button", { name: /Next episode .*Mark watched/ });
    mark.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(mark).not.toBeInTheDocument();
    const leave = page.getByRole("button", { name: "Leave show" });
    if (scenario === "moved") leave.element().focus();
    if (scenario === "away") {
      await leave.click();
      page.getByRole("link", { name: "Library" }).element().focus();
    }
    release();
    if (scenario === "failed") {
      await expect.element(page.getByRole("alert")).toHaveTextContent("Watch save failed");
      await expect.element(mark, { timeout: 650 }).toHaveFocus();
    } else if (scenario === "away") {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          resolve();
        }),
      );
      await expect.element(page.getByRole("link", { name: "Library" })).toHaveFocus();
    } else {
      await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
      if (scenario === "moved") await expect.element(leave).toHaveFocus();
      else {
        await expect
          .element(page.getByRole("group", { name: "Rate this series" }), { timeout: 650 })
          .toHaveFocus();
        await userEvent.keyboard("{Tab}");
        await expect.element(page.getByRole("button", { name: "More like this" })).toHaveFocus();
      }
    }
    expect(save).not.toHaveBeenCalled();
  },
);

it("returns keyboard Retry to the saved thumb without clearing on held Enter", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(result("up", 1))
    .mockResolvedValueOnce(result(null, 2));
  cleanup = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote, save }} />);
  const up = page.getByRole("button", { name: "More like this" });
  await up.click();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect.element(retry).toBeVisible();
  retry.element().focus();
  await userEvent.keyboard("{Enter>3/}");
  expect(save.mock.calls).toEqual([
    ["up", 0],
    ["up", 0],
  ]);
  await expect.element(up).toHaveAttribute("aria-pressed", "true");
  await expect.element(up).toHaveFocus();
  await userEvent.keyboard(" ");
  await expect.element(up).toHaveAttribute("aria-pressed", "false");
});

it.each(["saved", "conflict", "moved"])(
  "keeps a keyboard clear retry safe when %s",
  async (scenario) => {
    let release!: (outcome: VoteResult) => void;
    const response = new Promise<VoteResult>((resolve) => {
      release = resolve;
    });
    const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(response);
    cleanup = mount(
      <ShowPage
        show={completed}
        onChange={vi.fn()}
        finish={{ vote: result("up", 1).vote, save }}
      />,
    );
    const up = page.getByRole("button", { name: "More like this" });
    const down = page.getByRole("button", { name: "Less like this" });
    up.element().focus();
    await userEvent.keyboard("{Enter}");
    const retry = page.getByRole("button", { name: "Retry" });
    await expect.element(retry).toBeVisible();
    retry.element().focus();
    await userEvent.keyboard("{Enter>3/}");
    await expect.element(up, { timeout: 500 }).toHaveFocus();
    await expect.element(up).toHaveAttribute("aria-busy", "true");
    await expect.element(up).toHaveAttribute("aria-pressed", "true");
    if (scenario === "moved") await userEvent.tab();
    release(scenario === "conflict" ? { ...result("down", 2), conflict: true } : result(null, 2));
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent(
        scenario === "conflict"
          ? "Vote changed in another tab. Showing the latest choice."
          : "Vote cleared",
      );
    await expect.element(scenario === "moved" ? down : up).toHaveFocus();
    await expect.element(down).toHaveAttribute("aria-pressed", String(scenario === "conflict"));
    expect(save.mock.calls).toEqual([
      [null, 1],
      [null, 1],
    ]);
  },
);

it("distinguishes the selected thumb without color or keyboard focus", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "forced-colors", value: "active" }],
  });
  try {
    cleanup = mount(
      <ShowPage
        show={completed}
        onChange={vi.fn()}
        finish={{ vote: { choice: "up", revision: 1 }, save: vi.fn() }}
      />,
    );
    const border = (name: string) =>
      getComputedStyle(page.getByRole("button", { name }).element()).borderStyle;
    expect(border("More like this")).not.toEqual(border("Less like this"));
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("offers Reload when a previous server cannot check the ballot's membership", async () => {
  const save = vi
    .fn()
    .mockRejectedValue(new Error('[{"code":"unrecognized_keys","keys":["addedAt"]}]'));
  cleanup = mount(<ShowPage show={completed} onChange={vi.fn()} finish={{ vote, save }} />);
  await page.getByRole("button", { name: "More like this" }).click();
  await expect
    .element(page.getByRole("button", { name: "Reload" }), { timeout: 900 })
    .toBeEnabled();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});
