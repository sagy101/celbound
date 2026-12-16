import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { expectStillWatch, stillModes } from "../../tests/watch-motion";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { WatchFeedback } from "../show/components/watch-feedback";
import { makeFeed } from "./feed";
import { Home } from "./Home";
import "../../ui/tokens.css";
let cleanup: () => void;
afterEach(() => {
  cleanup();
});
function Reader({
  hold,
  last = false,
  another = false,
  undoHold,
  duplicate = false,
  illustrated = false,
  longQueue = false,
}: {
  hold?: Promise<void>;
  last?: boolean;
  another?: boolean;
  undoHold?: Promise<void>;
  duplicate?: boolean;
  illustrated?: boolean | "wide";
  longQueue?: boolean;
}) {
  const [seen, setSeen] = useState(false);
  const first = series("Moonlight", {
    episodes: [
      episode(1, { watched: true }),
      episode(2, { watched: seen }),
      ...(last ? [] : [episode(3)]),
    ],
  });
  const second = series("Summer train", {
    tmdbId: 8,
    episodes: [episode(9, { watched: true }), episode(10)],
  });
  const shows = last && !another ? [first] : [first, second];
  if (longQueue) {
    for (const n of [11, 12, 13]) {
      shows.push(series("Sunset " + String(n), { tmdbId: n, episodes: [episode(n)] }));
    }
  }
  const feed = makeFeed(shows, "2026-02-01", null);
  for (const { current, next } of feed.queue) {
    if (illustrated === "wide") {
      current.stillUrl =
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"/>';
      if (next) next.stillUrl = current.stillUrl + "#next";
    } else if (illustrated && current.id === "2") current.stillUrl = "/issue-cat.webp";
  }
  return (
    <>
      <Home
        feed={feed}
        save={async () => {
          await hold;
          setSeen(true);
          return { undoToken: duplicate ? null : "saved", milestone: last ? "caught-up" : null };
        }}
        restore={async () => {
          await undoHold;
          setSeen(false);
          return Promise.resolve({ restored: 1, skipped: 0 });
        }}
      />
      <button
        onClick={() => {
          setSeen(true);
        }}
      >
        Refresh
      </button>
    </>
  );
}
const tick = (ep: number) =>
  page.getByRole("button", {
    name: new RegExp("Mark Moonlight season 1 episode " + String(ep) + " watched"),
  });
function expectReachable(button: Element) {
  const { x, y, width, height } = button.getBoundingClientRect();
  expect(button.contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
}
const undo = page.getByRole("button", { name: "Undo" });
const effects = (el: Element) =>
  el.getAnimations({ subtree: true }).filter((a) => a.id.startsWith("watch-"));
const progress = page.getByRole("progressbar", { name: "Season progress" }).first();

it.each(stillModes)("keeps receipts and focus without watch motion under %s", async (mode) => {
  cleanup = mount(<Reader />);
  await expectStillWatch(mode, tick(2), tick(3), /Moonlight marked watched/);
});

it("presses the saved episode in its own slot, fills progress and unwinds on Undo", async () => {
  cleanup = mount(<Reader />);
  expect(effects(document.body)).toHaveLength(0);
  await tick(2).click();
  await expect.element(undo).toBeVisible();
  expect(effects(tick(3).element())).not.toHaveLength(0);
  expect(effects(page.getByText("EP03", { exact: true }).element())).not.toHaveLength(0);
  expect(effects(progress.element())).not.toHaveLength(0);
  expect(effects(page.getByRole("article").nth(1).element())).toHaveLength(0);
  await undo.click();
  await expect.element(tick(2)).toBeEnabled();
  expect(effects(tick(2).element())).not.toHaveLength(0);
  expect(effects(progress.element())).not.toHaveLength(0);
});
it("previews the next chapter but keeps confirmed ink until the write resolves", async () => {
  let reject!: (e: Error) => void;
  const hold = new Promise<void>((_, no) => {
    reject = no;
  });
  cleanup = mount(<Reader hold={hold} />);
  await tick(2).click();
  await expect.element(tick(3)).toBeDisabled();
  expect.soft(progress.element().getAttribute("value")).toBe("1");
  expect(page.getByText("Saving S1 · E2…", { exact: true }).all()).toHaveLength(1);
  expect(effects(document.body)).toHaveLength(0);
  reject(Error("offline"));
  await expect.element(tick(2)).toBeEnabled();
  expect(effects(document.body)).toHaveLength(0);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.element(tick(3)).toBeEnabled();
  expect(effects(document.body)).toHaveLength(0);
});
it("keeps the final episode in place while saving, then turns into completion and reverses", async () => {
  let release!: () => void;
  const hold = new Promise<void>((yes) => {
    release = yes;
  });
  cleanup = mount(<Reader last hold={hold} />);
  await tick(2).click();
  expect(page.getByText("Chapter 2").all()).toHaveLength(1);
  const caught = page.getByRole("heading", { name: "You’re caught up" });
  expect(caught.all()).toHaveLength(0);
  release();
  await expect.element(undo).toBeEnabled();
  expect(effects(caught.element())).not.toHaveLength(0);
  await undo.click();
  await expect.element(tick(2)).toBeEnabled();
  expect(effects(tick(2).element())).not.toHaveLength(0);
});
it("never stamps a background change that was already saved elsewhere", async () => {
  cleanup = mount(<Reader duplicate />);
  await tick(2).click();
  await expect.element(page.getByText("Already marked watched.")).toBeVisible();
  expect(effects(document.body)).toHaveLength(0);
});

it("keeps the episode number clear of the date and the check visible throughout the transfer", async () => {
  await page.viewport(1440, 900);
  cleanup = mount(<Reader />);
  await document.fonts.ready;
  await tick(2).click();
  await expect.element(undo).toBeVisible();
  const number = page.getByText("EP03", { exact: true }).element();
  for (const animation of effects(number)) {
    animation.pause();
    animation.currentTime = 0;
  }
  const date = page.getByText(/Aired/).first().element().getBoundingClientRect();
  expect.soft(number.getBoundingClientRect().bottom).toBeLessThanOrEqual(date.top);
  const film = document.querySelector(".print-film");
  if (film instanceof HTMLElement) {
    film.style.pointerEvents = "auto";
    const action = tick(3).element();
    const rect = action.getBoundingClientRect();
    expect(
      action.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
    ).toBe(true);
  }
});

it.each(["empty", "another", "continuing"])(
  "keeps the keyboard on the queue after a mark and Undo with %s",
  async (mode) => {
    await page.viewport(390, 844);
    cleanup = mount(<Reader last={mode !== "continuing"} another={mode === "another"} />);
    tick(2).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(undo).toBeEnabled();
    const destination =
      mode === "empty"
        ? page.getByRole("heading", { name: "You’re caught up" })
        : mode === "another"
          ? page.getByRole("link", { name: "Summer train" })
          : tick(3);
    expect.soft(document.activeElement).toBe(destination.element());
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(tick(2)).toBeEnabled();
    await expect.element(tick(2), { timeout: 500 }).toHaveFocus();
    // Native scroll snap can keep the successor in view while the restored button has focus.
    expectReachable(tick(2).element());
  },
);

it.each(["mark", "undo"])("leaves intervening focus alone during a delayed %s", async (mode) => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  cleanup = mount(
    mode === "mark" ? <Reader last hold={promise} /> : <Reader last undoHold={promise} />,
  );
  tick(2).element().focus();
  await userEvent.keyboard("{Enter}");
  if (mode === "undo") {
    await expect.element(undo).toBeEnabled();
    undo.element().focus();
    await userEvent.keyboard("{Enter}");
  }
  const elsewhere = page.getByRole("button", { name: "Refresh" });
  elsewhere.element().focus();
  resolve();
  await expect.element(mode === "mark" ? undo : tick(2)).toBeEnabled();
  await expect.element(elsewhere).toHaveFocus();
});

it.each(["next show", "failed save", "undo"])(
  "removes the outgoing still immediately on %s",
  async (outcome) => {
    let resolve!: () => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    cleanup = mount(<Reader last={outcome === "next show"} another illustrated hold={promise} />);
    const still = document.querySelector<HTMLImageElement>(".card-art img");
    if (!still) throw Error("Expected a ready still");
    await still.decode();
    const mark = tick(2).element();
    if (!(mark instanceof HTMLButtonElement)) throw Error("Expected a watch button");
    mark.click();
    expect(document.querySelector(".print-film img")?.getAttribute("src")).toBe("/issue-cat.webp");
    if (outcome === "failed save") {
      reject(Error("offline"));
      await expect.poll(() => page.getByRole("alert").all().length, { interval: 5 }).toBe(1);
    } else {
      resolve();
      await expect.poll(() => undo.all().length, { interval: 5 }).toBe(1);
      if (outcome === "undo") {
        const button = undo.element();
        if (!(button instanceof HTMLButtonElement)) throw Error("Expected an undo button");
        button.click();
        await expect.poll(() => tick(2).all().length, { interval: 5 }).toBe(1);
      }
    }
    expect(document.querySelector(".print-film")).toBeNull();
  },
);

it("brings a finished show back into view after pointer Undo without focusing its Watch button", async () => {
  await page.viewport(390, 844);
  cleanup = mount(<Reader last another />);
  await tick(2).click();
  await undo.click();
  await expect.element(tick(2)).toBeEnabled();
  const target = tick(2).element();
  expectReachable(target);
  expect(document.activeElement).not.toBe(target);
});

it.each(["touch", "wheel"])(
  "respects a %s move along the queue during delayed Undo",
  async (input) => {
    await page.viewport(390, 844);
    let release!: () => void;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    cleanup = mount(<Reader last another longQueue undoHold={pending} />);
    await tick(2).click();
    await undo.click();
    const chosen = page.getByRole("link", { name: "Sunset 11" }).element();
    const rail = chosen.closest(".episode-rail");
    if (!rail) throw Error("Missing queue");
    rail.dispatchEvent(
      input === "touch"
        ? new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", isPrimary: true })
        : new WheelEvent("wheel", { bubbles: true, deltaX: 320 }),
    );
    chosen.scrollIntoView({ inline: "start", block: "nearest", behavior: "instant" });
    await new Promise(requestAnimationFrame);
    expectReachable(chosen);
    release();
    await expect.element(tick(2)).toBeEnabled();
    await new Promise(requestAnimationFrame);
    expectReachable(chosen);
  },
);

it("unwinds only the restored frame and leaves Watch usable throughout", async () => {
  cleanup = mount(<Reader />);
  await tick(2).click();
  await undo.click();
  await expect.element(tick(2)).toBeEnabled();
  const frame = document.querySelector(".card-art > .missing-art");
  if (!frame) throw Error("Missing restored print");
  expect(effects(frame)).not.toHaveLength(0);
  expect(effects(page.getByRole("article").nth(1).element())).toHaveLength(0);
  expectReachable(tick(2).element());
  await tick(2).click();
  await expect.element(tick(3)).toBeEnabled();
  expect(effects(frame)).toHaveLength(0);
});

it("keeps a completed volume still when returning to Up Next with live Undo", async () => {
  function Chapters() {
    const [seen, setSeen] = useState(false);
    const feed = makeFeed(
      [series("Moonlight", { episodes: [episode(2, { watched: seen })] })],
      "2026-02-01",
      null,
    );
    const [home, setHome] = useState(true);
    return (
      <WatchFeedback chapter={home ? "/" : "/library"}>
        <button
          onClick={() => {
            setHome(!home);
          }}
        >
          Switch
        </button>
        {home && (
          <Home
            feed={feed}
            save={() => {
              setSeen(true);
              return Promise.resolve({ undoToken: "confirmed", milestone: "completed" });
            }}
            restore={() => Promise.resolve({ restored: 1, skipped: 0 })}
          />
        )}
      </WatchFeedback>
    );
  }
  cleanup = mount(<Chapters />);
  await tick(2).click();
  await expect.element(undo).toBeEnabled();
  const receipt = undo.element().closest("[role=group]");
  if (!receipt) throw Error("Missing completion receipt");
  expect(receipt.getAnimations({ subtree: true })).not.toHaveLength(0);
  for (const effect of receipt.getAnimations({ subtree: true })) effect.finish();
  const switchChapter = page.getByRole("button", { name: "Switch" });
  await switchChapter.click();
  await switchChapter.click();
  await expect.element(undo).toBeEnabled();
  expect(
    receipt
      .getAnimations({ subtree: true })
      .filter((animation) => animation.playState === "running"),
  ).toHaveLength(0);
});

it("joins the outgoing and next still at the same edge inside the panel", async () => {
  cleanup = mount(<Reader illustrated="wide" />);
  const initial = document.querySelector<HTMLImageElement>(".card-art > img");
  if (!initial) throw Error("Missing first still");
  await initial.decode();
  const panel = initial.getBoundingClientRect();
  await tick(2).click();
  await expect.element(undo).toBeEnabled();
  const outgoing = document.querySelector(".print-film");
  const incoming = document.querySelector(".card-art > img");
  if (!outgoing || !incoming) throw Error("Missing frame");
  for (const effect of [...outgoing.getAnimations(), ...incoming.getAnimations()]) {
    effect.pause();
    effect.currentTime = 90;
  }
  const edge = outgoing.getBoundingClientRect().right;
  expect(edge).toBeGreaterThan(panel.left);
  expect(edge).toBeLessThan(panel.right);
  expect(incoming.getBoundingClientRect().left).toBeCloseTo(edge, 0);
  expectReachable(tick(3).element());
  await undo.click();
  await expect.element(tick(2)).toBeEnabled();
  expect(outgoing.isConnected).toBe(false);
});
