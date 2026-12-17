import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { flushSync } from "react-dom";
import { Shell } from "../../../ui/shell";
import { expectStillWatch } from "../../../tests/watch-motion";
import { episode, mount, series } from "../../show/components/catalog-fixture";
import { ShowPage } from "../../show/components/ShowPage";
import { makeFeed } from "../../up-next/feed";
import { Home } from "../../up-next/Home";
import { CinemaContext, type CinemaAccess } from "../context";
import "../../../ui/tokens.css";

const today = "2026-12-16";
const courier = series("Sky Courier", {
  episodes: [
    episode(4, { watched: true, name: "A Storm at Dawn" }),
    episode(6, { tmdbId: 406, name: "Beyond the Cloud Line" }),
    episode(7, { tmdbId: 407, name: "A Letter from Home" }),
    episode(8, { name: "Night Flight" }),
    episode(9, { airDate: "2026-12-18" }),
    episode(10, { airDate: null }),
    episode(11, { seasonNumber: 0 }),
  ],
});
function connected() {
  return {
    status: "connected",
    episode: vi.fn<CinemaAccess["episode"]>(({ episodeId }) => {
      if (episodeId === 406) return { ready: true, progress: { position: 582, duration: 1440 } };
      return { ready: episodeId !== 8 };
    }),
    open: vi.fn<CinemaAccess["open"]>(),
    preferences: { audio: "ja", subtitles: "en" },
    connect: vi.fn(),
    disconnect: vi.fn(),
    save: vi.fn(),
    override: vi.fn(),
  } satisfies CinemaAccess;
}
const button = (name: string | RegExp) => page.getByRole("button", { name });
let cleanup: () => void;
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("font-size");
});

it("keeps the next title inert and opens exact queue, guide, replay and service targets", async () => {
  const access = connected();
  const change = vi.fn();
  cleanup = mount(
    <CinemaContext value={access}>
      <ShowPage show={courier} today={today} onChange={change} />
    </CinemaContext>,
  );
  expect(access.open).not.toHaveBeenCalled();
  expect(access.episode.mock.calls.some(([e]) => e.episode >= 9)).toBe(false);
  const title = page.getByText("Beyond the Cloud Line").first();
  expect(title.element().closest("button,a")).toBeNull();
  await title.click();
  expect(change).not.toHaveBeenCalled();
  const actions = [
    [button("Resume S01E06 at 09:42 / 24:00"), 406, 6, "queue"],
    [button("Replay S01E04"), 4, 4, "episode"],
    [button("Resume S01E06 at 09:42"), 406, 6, "episode"],
    [button("Play S01E07"), 407, 7, "episode"],
    [button("Find a stream for S01E08"), 8, 8, "episode"],
  ] as const;
  for (const [control, episodeId, number, intent] of actions) {
    await control.click();
    expect(access.open).toHaveBeenCalledExactlyOnceWith(
      {
        showId: courier.tmdbId,
        addedAt: courier.addedAt,
        episodeId,
        season: 1,
        episode: number,
        intent,
      },
      control.element(),
    );
    access.open.mockClear();
  }
  await button(/^Specials /).click();
  expect(button(/S00E11/).all()).toHaveLength(1);
  expect(access.episode.mock.calls.some(([e]) => e.season === 0)).toBe(false);
  expect(change).not.toHaveBeenCalled();
});

it.each(["setup", "paused", "dropped", "unsupported", "ambiguous"] as const)(
  "keeps tracker-only actions for %s",
  async (state) => {
    const access = connected();
    if (state === "unsupported") access.episode.mockReturnValue(null);
    const show = series("Night Shift", {
      status: state === "paused" || state === "dropped" ? state : "watching",
      episodes: [
        episode(1),
        ...(state === "ambiguous" ? [episode(1, { tmdbId: 101, watched: true })] : []),
      ],
    });
    const change = vi.fn().mockResolvedValue(undefined);
    cleanup = mount(
      <CinemaContext value={{ ...access, status: state === "setup" ? "setup" : "connected" }}>
        <ShowPage show={show} onChange={change} today={today} />
        <Home feed={makeFeed([show], today, null)} save={vi.fn()} restore={vi.fn()} />
      </CinemaContext>,
    );
    if (state !== "unsupported") expect(access.episode).not.toHaveBeenCalled();
    expect(button(/^(Play|Replay|Resume|Find a stream for)/).all()).toHaveLength(0);
    const original = button(/Next episode .*Mark watched/);
    expect(original.element().textContent).toContain("Chapter 1");
    await original.click();
    expect(change).toHaveBeenCalledExactlyOnceWith({
      kind: "episode",
      episodeId: 1,
      watched: true,
    });
  },
);

it("opens a planned show's first episode without a queue expectation", async () => {
  const access = connected();
  const show = series("Unseen", { status: "plan", episodes: [episode(1)] });
  cleanup = mount(
    <CinemaContext value={access}>
      <ShowPage show={show} today={today} onChange={vi.fn()} />
    </CinemaContext>,
  );
  await button("Play S01E01").first().click();
  expect(access.open.mock.calls[0]?.[0].intent).toBe("episode");
});

it.each([
  [360, 100],
  [360, 200],
  [1440, 100],
])("keeps aligned 44px actions at %ipx and %i%% text", async (width, size) => {
  await page.viewport(width, 800);
  document.documentElement.style.fontSize = String(size) + "%";
  const show = {
    ...courier,
    episodes: [
      ...courier.episodes,
      episode(1111, { name: "A Long Journey " + "FarOff".repeat(15) }),
    ],
  };
  cleanup = mount(
    <CinemaContext value={connected()}>
      <ShowPage show={show} today={today} onChange={vi.fn()} />
    </CinemaContext>,
  );
  await document.fonts.ready;
  const tick = button("Mark S01E06 watched").element().getBoundingClientRect();
  for (const row of document.querySelectorAll(".show-episode")) {
    const watch = row.querySelector(".show-episode-tick")?.getBoundingClientRect();
    expect(watch?.left).toEqual(tick.left);
    const action = row.querySelector(".episode-play")?.getBoundingClientRect();
    if (action) expect(action.right).toBeLessThan(tick.left);
  }
  for (const target of button(/(Play |Replay |Resume |Find a stream for |Mark )/).all()) {
    const box = target.element().getBoundingClientRect();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(width);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

it("preserves the separate watch stamp, focus and Undo in reduced motion", async () => {
  function Reader() {
    const [watched, mark] = useState(false);
    const show = {
      ...courier,
      episodes: courier.episodes.map((e) => (e.tmdbId === 406 ? { ...e, watched } : e)),
    };
    return (
      <ShowPage
        show={show}
        today={today}
        onChange={(action) => {
          if (action.kind === "episode") {
            mark(true);
            return Promise.resolve({ undoToken: "mark" });
          }
          mark(false);
          return Promise.resolve({ undo: { restored: 1, skipped: 0 } });
        }}
      />
    );
  }
  const access = connected();
  cleanup = mount(
    <CinemaContext value={access}>
      <Reader />
    </CinemaContext>,
  );
  await expectStillWatch(
    "reduced motion",
    button(/Next episode .*S01E06.*Mark watched/),
    button(/Next episode .*S01E07.*Mark watched/),
    /Episode marked watched/,
  );
  expect(access.open).not.toHaveBeenCalled();
});

it("keeps the story link and drops a dragged or cancelled activation on either queue control", async () => {
  await page.viewport(360, 800);
  const access = connected();
  const save = vi.fn().mockResolvedValue({ undoToken: null, milestone: null });
  const feed = makeFeed([courier, series("Return", { tmdbId: 8 })], today, null);
  cleanup = mount(
    <CinemaContext value={access}>
      <Home feed={feed} save={save} restore={vi.fn()} />
    </CinemaContext>,
  );
  expect(page.getByText("3 ready").all()).toHaveLength(0);
  const watch = button(/Mark Sky Courier/);
  const play = button(/Resume .*S01E06/);
  await expect
    .element(page.getByRole("link", { name: "Sky Courier" }).first())
    .toHaveAttribute("href", "/show/7");
  for (const control of [play, watch]) {
    const target = control.element();
    const finger = {
      isPrimary: true,
      pointerType: "touch",
      pointerId: 4,
      bubbles: true,
      clientX: 130,
    };
    for (const step of ["pointermove", "pointercancel"]) {
      target.dispatchEvent(new PointerEvent("pointerdown", finger));
      target.dispatchEvent(new PointerEvent(step, { ...finger, clientX: 80 }));
      target.dispatchEvent(new PointerEvent("click", { ...finger, detail: 1 }));
    }
  }
  expect(access.open).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  await play.click();
  expect(access.open).toHaveBeenCalledExactlyOnceWith(
    { showId: 7, addedAt: courier.addedAt, episodeId: 406, season: 1, episode: 6, intent: "queue" },
    play.element(),
  );
  await watch.click();
  expect(save).toHaveBeenCalledExactlyOnceWith(406);
});

it.each(["watch", "play"])(
  "a native swipe from %s changes cards without activating either action",
  async (action) => {
    await page.viewport(360, 800);
    const access = connected();
    const save = vi.fn();
    const feed = makeFeed([courier, series("Return", { tmdbId: 8 })], today, null);
    cleanup = mount(
      <CinemaContext value={access}>
        <Shell path="/" date={today}>
          <Home feed={feed} save={save} restore={vi.fn()} />
        </Shell>
      </CinemaContext>,
    );
    const browser = cdp();
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await document.fonts.ready;
      const box = button(action === "play" ? /Resume .*S01E06/ : /Mark Sky Courier/)
        .element()
        .getBoundingClientRect();
      const frame = window.frameElement?.getBoundingClientRect();
      const y =
        (frame?.top ?? 0) + (box.top + box.height / 2) * (frame ? frame.height / innerHeight : 1);
      for (let dx = 0; dx <= 180; dx += 20) {
        const x =
          (frame?.left ?? 0) + (box.right - 12 - dx) * (frame ? frame.width / innerWidth : 1);
        await browser.send("Input.dispatchTouchEvent", {
          type: dx ? "touchMove" : "touchStart",
          touchPoints: [{ id: 1, x, y }],
        });
        await new Promise(requestAnimationFrame);
      }
      // The pager changes halfway through the swipe. Let Chromium finish snapping
      // before the rail unmounts and touch emulation is disabled.
      const rail = document.querySelector(".episode-rail");
      const destination = rail?.children.item(1);
      if (!rail || !(destination instanceof HTMLElement)) throw Error("Missing next show");
      const settled = new Promise<void>((resolve) => {
        rail.addEventListener(
          "scrollend",
          () => {
            resolve();
          },
          { once: true },
        );
      });
      await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await settled;
      expect(rail.scrollLeft).toBeCloseTo(destination.offsetLeft, 0);
      await expect
        .element(page.getByText("2 / 2", { exact: true }), { timeout: 1800 })
        .toBeVisible();
      expect(save).not.toHaveBeenCalled();
      expect(access.open).not.toHaveBeenCalled();
    } finally {
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  },
);

it("drops a held key after a fresh library membership replaces a queue episode", async () => {
  const access = connected();
  let replace!: () => void;
  function Reader() {
    const [addedAt, setDate] = useState(courier.addedAt);
    replace = () => {
      setDate("2026-12-16");
    };
    return (
      <Home
        feed={makeFeed([{ ...courier, addedAt }], today, null)}
        save={vi.fn()}
        restore={vi.fn()}
      />
    );
  }
  cleanup = mount(
    <CinemaContext value={access}>
      <Reader />
    </CinemaContext>,
  );
  const play = button(/Resume .*S01E06/);
  play.element().focus();
  await userEvent.keyboard("{Space>}");
  flushSync(replace);
  await userEvent.keyboard("{/Space}");
  expect(access.open).not.toHaveBeenCalled();
  await play.click();
  expect(access.open.mock.calls[0]?.[0].addedAt).toBe("2026-12-16");
});

it("returns to the queue watch stamp after marking and undoing with the keyboard", async () => {
  await page.viewport(360, 800);
  const access = connected();
  function Reader() {
    const [watched, mark] = useState(false);
    const show = {
      ...courier,
      episodes: courier.episodes.map((e) => (e.tmdbId === 406 ? { ...e, watched } : e)),
    };
    return (
      <Home
        feed={makeFeed([show], today, null)}
        save={() => {
          mark(true);
          return Promise.resolve({ undoToken: "saved", milestone: null });
        }}
        restore={() => {
          mark(false);
          return Promise.resolve({ restored: 1, skipped: 0 });
        }}
      />
    );
  }
  cleanup = mount(
    <CinemaContext value={access}>
      <Shell path="/" date={today}>
        <Reader />
      </Shell>
    </CinemaContext>,
  );
  await expectStillWatch(
    "reduced motion",
    button(/Mark Sky Courier season 1 episode 6/),
    button(/Mark Sky Courier season 1 episode 7/),
    /Sky Courier marked watched/,
  );
  expect(access.open).not.toHaveBeenCalled();
  expect(button(/Resume .*S01E06/).all()).toHaveLength(1);
});

it("restores the tracker controls and layout on disconnect", async () => {
  await page.viewport(360, 800);
  const access = connected();
  let change!: (connected: boolean) => void;
  function Reader() {
    const [enabled, setEnabled] = useState(false);
    change = setEnabled;
    return (
      <CinemaContext value={enabled ? access : null}>
        <ShowPage show={courier} today={today} onChange={vi.fn()} />
        <Home feed={makeFeed([courier], today, null)} save={vi.fn()} restore={vi.fn()} />
      </CinemaContext>
    );
  }
  cleanup = mount(<Reader />);
  await document.fonts.ready;
  const layout = () =>
    button(/Next episode|Mark /)
      .all()
      .map((item) => {
        const { x, y, width, height } = item.element().getBoundingClientRect();
        return { x, y, width, height, label: item.element().getAttribute("aria-label") };
      });
  const original = layout();
  flushSync(() => {
    change(true);
  });
  expect(button(/^Resume /).all()).toHaveLength(3);
  flushSync(() => {
    change(false);
  });
  expect(button(/^(Play|Replay|Resume|Find a stream for)/).all()).toHaveLength(0);
  expect(layout()).toEqual(original);
  expect(access.open).not.toHaveBeenCalled();
});

it("pins an explicit season across a playback update until Jump", async () => {
  const show = series("Late Train", {
    episodes: [episode(1), episode(2, { seasonNumber: 2, episodeNumber: 1, name: "The return" })],
  });
  const access = connected();
  function Reader() {
    const [played, setPlayed] = useState(false);
    const episodes = show.episodes.map((e) =>
      e.seasonNumber === 1 ? { ...e, watched: played } : e,
    );
    return (
      <CinemaContext
        value={{
          ...access,
          open: () => {
            setPlayed(true);
          },
        }}
      >
        <ShowPage show={{ ...show, episodes }} today={today} onChange={vi.fn()} />
      </CinemaContext>
    );
  }
  cleanup = mount(<Reader />);
  await button("Play S01E01").last().click();
  await expect.element(button("Replay S01E01")).toBeEnabled();
  await button("Jump to S02E01").click();
  await expect.element(page.getByRole("heading", { name: "The return" })).toHaveFocus();
});
