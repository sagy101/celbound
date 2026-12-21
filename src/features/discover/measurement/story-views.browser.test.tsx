import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { mount } from "../../show/components/catalog-fixture";
import { DiscoverPage } from "../DiscoverPage";
import type { DiscoverCard } from "../types";
import type { AddPick } from "../usePickActions";
import type { OnRoster } from "./roster";
import type { OnView } from "./observe";
import "../../../ui/tokens.css";

function volume(id: number): DiscoverCard {
  return {
    id,
    tmdbId: id + 100,
    title: "Journey " + String(id),
    banner: null,
    poster: null,
    trailer: id === 6 ? "https://www.youtube.com/watch?v=QuizPuzzle1" : null,
    premiere: null,
    score: 80,
    genres: [],
    services: [],
    why: "Mystery",
    inLibrary: false,
    wildcard: id === 11,
  };
}

let cleanup: () => void;
const original = location.href;
afterEach(() => {
  cleanup();
  history.replaceState(null, "", original);
  vi.restoreAllMocks();
});

const button = (name: string) => page.getByRole("button", { name, exact: true });
const story = (id: number) => page.getByRole("dialog", { name: volume(id).title, exact: true });
function setup(id?: number, interactions = false, sequels: DiscoverCard[] = []) {
  if (id) history.replaceState(null, "", "#anime-" + String(id));
  const archive = Array.from({ length: 10 }, (_, i) => ({
    ...volume(i + 10),
    archiveIssue: "back-issue",
    archiveInteractions: interactions,
  }));
  const picks = [1, 2, 3].map(volume);
  const onView = vi.fn<OnView>();
  const archiveView = vi.fn<(issue: string, view: Parameters<OnView>[0]) => void>();
  const add = vi.fn<AddPick>().mockResolvedValue({ inserted: true });
  cleanup = mount(
    <DiscoverPage
      data={{
        season: "Fall",
        researchInteractions: interactions,
        nextSeason: "Winter",
        picks,
        sequels,
        upcoming: [volume(4), volume(5)],
      }}
      loadArchive={() => Promise.resolve(archive)}
      initialArchive={archive}
      eligibility={{ tracked: [110], dropped: [], dismissed: [2] }}
      onView={onView}
      onArchiveView={archiveView}
      add={add}
      dismiss={vi.fn()}
    />,
  );
  return { onView, archiveView, add };
}

it("credits a completed turn at the displayed slot without counting a return or Plan twice", async () => {
  const { onView, add } = setup();
  await page.getByRole("link", { name: "Journey 1", exact: true }).click();
  await button("Next story").click();
  await expect.element(story(3)).toBeVisible();
  expect(onView.mock.calls).toEqual([
    [{ id: 1, position: 1, lead: true, kind: "action" }],
    [{ id: 3, position: 2, lead: false, kind: "action" }],
  ]);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(story(1)).toBeVisible();
  await button("Plan series").click();
  expect(add).toHaveBeenCalledExactlyOnceWith(101, 1);
  expect(onView).toHaveBeenCalledTimes(2);
});

it("attributes a keyboard turn to the later printed archive slot after exclusions", async () => {
  const { archiveView, onView } = setup();
  await button("Show more archive picks").click();
  await page.getByRole("link", { name: "Journey 17", exact: true }).click();
  await expect.element(story(17)).toBeVisible();
  button("Next story").element().focus();
  await userEvent.keyboard("{End}");
  await expect.element(story(19)).toBeVisible();
  expect(archiveView.mock.calls).toEqual([
    ["back-issue", { id: 17, position: 7, lead: false, kind: "action" }],
    ["back-issue", { id: 19, position: 9, lead: false, kind: "action" }],
  ]);
  expect(onView.mock.calls.some(([view]) => view.id === 19)).toBe(false);
});

it("starts a view before Plan from a restored story without holding Add for measurement", async () => {
  const { onView, add } = setup(1);
  await expect.element(story(1)).toBeVisible();
  expect(onView).not.toHaveBeenCalled();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  onView.mockReturnValue(held);
  try {
    await button("Plan series").click();
    expect(add).toHaveBeenCalledExactlyOnceWith(101, 1);
    expect(onView).toHaveBeenCalledExactlyOnceWith({
      id: 1,
      position: 1,
      lead: true,
      kind: "action",
    });
    expect(onView).toHaveBeenCalledBefore(add);
  } finally {
    finish();
  }
});

it("retries a failed story exposure once and skips a simulated turn", async () => {
  const { onView } = setup(1);
  await expect.element(story(1)).toBeVisible();
  const next = button("Next story").element();
  if (!(next instanceof HTMLButtonElement)) throw Error("Missing turn button");
  next.click();
  await expect.element(story(3)).toBeVisible();
  expect(onView).not.toHaveBeenCalled();
  onView.mockRejectedValueOnce(Error("Offline")).mockResolvedValue(undefined);
  await button("Previous story").click();
  await expect.element(story(1)).toBeVisible();
  expect(onView).toHaveBeenCalledTimes(2);
  expect(onView).toHaveBeenLastCalledWith({ id: 1, position: 1, lead: true, kind: "action" });
});

it("records the printed upcoming slot once across a turn and Plan", async () => {
  const { onView, archiveView, add } = setup(4);
  await expect.element(story(4)).toBeVisible();
  await button("Next story").click();
  await expect.element(story(5)).toBeVisible();
  await button("Plan series").click();
  expect(add).toHaveBeenCalledExactlyOnceWith(105, 5);
  expect(onView).toHaveBeenCalledExactlyOnceWith({
    section: "upcoming",
    id: 5,
    position: 2,
    lead: false,
    kind: "action",
  });
  expect(archiveView).not.toHaveBeenCalled();
});

it("keeps the foreground rule on a turn and still measures the later Plan", async () => {
  const { onView } = setup(1);
  await expect.element(story(1)).toBeVisible();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await button("Next story").click();
  await expect.element(story(3)).toBeVisible();
  expect(onView).not.toHaveBeenCalled();
  visibility.mockRestore();
  await button("Plan series").click();
  expect(onView).toHaveBeenCalledExactlyOnceWith({
    id: 3,
    position: 2,
    lead: false,
    kind: "action",
  });
});

it("does not invent a position for an archive deep link beyond the printed cards", async () => {
  const { archiveView, add } = setup(19);
  await expect.element(story(19)).toBeVisible();
  await button("Plan series").click();
  expect(add).toHaveBeenCalledExactlyOnceWith(119, 19);
  expect(archiveView).not.toHaveBeenCalled();
});

it("separates opted-in preview and repeated browsing from one qualified view per card", async () => {
  const { onView } = setup(undefined, true);
  await page.getByRole("link", { name: "Journey 1", exact: true }).click();
  await button("Next story").click();
  await expect.element(story(3)).toBeVisible();
  await button("Previous story").click();
  await expect.element(story(1)).toBeVisible();
  expect(onView.mock.calls.map(([v]) => [v.kind, v.id])).toEqual([
    ["action", 1],
    ["preview", 1],
    ["action", 3],
    ["browse", 3],
    ["browse", 1],
  ]);
});

it("counts only the opening wildcard action in its own archive issue", async () => {
  const { archiveView } = setup(undefined, true);
  const toggle = page.getByLabelText("Wildcard for variety. How was it picked?");
  await toggle.click();
  await toggle.click();
  expect(archiveView.mock.calls).toEqual([
    ["back-issue", { id: 11, position: 1, lead: false, kind: "action" }],
    ["back-issue", { id: 11, position: 1, lead: false, kind: "explanation" }],
  ]);
});

it("counts explicit Play requests separately from the sequel view, even with no player", async () => {
  const { onView } = setup(undefined, true, [volume(6)]);
  await page.viewport(540, 270);
  try {
    await button("Trailer · Journey 6").click();
    await expect.element(page.getByText("Open on YouTube for more room.")).toBeVisible();
    await button("Play trailer").click();
    expect(document.querySelector("iframe")).toBeNull();
    expect(onView.mock.calls.map(([v]) => v)).toEqual(
      ["action", "play", "play"].map((kind) => ({
        id: 6,
        section: "sequels",
        position: 1,
        lead: true,
        kind,
      })),
    );
  } finally {
    await page.viewport(390, 844);
  }
});

it("reports actual printed lists before views, including later archive and filtered Upcoming", async () => {
  const onRoster = vi.fn<OnRoster>();
  const onView = vi.fn<OnView>(),
    archiveView = vi.fn<(issue: string, v: Parameters<OnView>[0]) => void>();
  const archive = [1, 10, 11, 12, 13, 14, 15, 16].map((id) => ({
    ...volume(id),
    archiveIssue: "older",
  }));
  const upcoming = [20, 21, 22, 23, 24, 25, 26, 27].map((id) => ({
    ...volume(id),
    services: id === 26 ? ["Private service"] : [],
  }));
  cleanup = mount(
    <DiscoverPage
      data={{ season: "Fall", nextSeason: "Winter", picks: [volume(1)], sequels: [], upcoming }}
      issue="current"
      onRoster={onRoster}
      onView={onView}
      onArchiveView={archiveView}
      initialArchive={archive}
      loadArchive={() => Promise.resolve(archive)}
      add={vi.fn()}
      dismiss={vi.fn()}
    />,
  );
  const prints = (section: string) => onRoster.mock.calls.filter(([, r]) => r.section === section);
  await expect.poll(() => prints("archive").length).toBe(1);
  expect(prints("picks")).toEqual([
    [
      "current",
      { kind: "surfaced", section: "picks", ids: [1], lead: true, limit: null, filtered: false },
    ],
  ]);
  expect(prints("archive")[0]).toEqual([
    "older",
    {
      kind: "surfaced",
      section: "archive",
      ids: [10, 11, 12, 13, 14, 15],
      limit: 6,
      lead: false,
      filtered: false,
    },
  ]);
  await button("Show more archive picks").click();
  expect(prints("archive")[1]).toEqual([
    "older",
    {
      kind: "revealed",
      section: "archive",
      ids: [10, 11, 12, 13, 14, 15, 16],
      limit: 12,
      lead: false,
      filtered: false,
    },
  ]);
  expect(archiveView.mock.calls.some(([, v]) => v.id === 16)).toBe(false);
  await page.getByRole("combobox", { name: "Streaming service" }).selectOptions("Private service");
  expect(prints("upcoming").at(-1)).toEqual([
    "current",
    { kind: "revised", section: "upcoming", ids: [26], limit: 6, lead: false, filtered: true },
  ]);
  expect(JSON.stringify(onRoster.mock.calls)).not.toContain("Private service");
  await page.getByRole("link", { name: "Journey 26", exact: true }).click();
  expect(onView).toHaveBeenCalledWith({
    kind: "action",
    section: "upcoming",
    id: 26,
    position: 1,
    lead: false,
  });
});

it("distinguishes an entirely hidden list and a duplicate-only archive from a view", async () => {
  const onRoster = vi.fn<OnRoster>();
  const archive = [{ ...volume(1), archiveIssue: "duplicate" }];
  const onView = vi.fn<OnView>();
  cleanup = mount(
    <DiscoverPage
      data={{ season: "Fall", nextSeason: "Winter", picks: [volume(1)], sequels: [], upcoming: [] }}
      issue="new"
      onRoster={onRoster}
      onView={onView}
      eligibility={{ tracked: [], dropped: [], dismissed: [1] }}
      loadArchive={() => Promise.resolve(archive)}
      initialArchive={archive}
      add={vi.fn()}
      dismiss={vi.fn()}
    />,
  );
  await expect.poll(() => onRoster.mock.calls.length).toBe(2);
  expect(onRoster.mock.calls).toEqual([
    [
      "new",
      { section: "picks", kind: "surfaced", ids: [], lead: false, limit: null, filtered: false },
    ],
    [
      "duplicate",
      { section: "archive", kind: "surfaced", ids: [], lead: false, limit: 6, filtered: false },
    ],
  ]);
  expect(onView).not.toHaveBeenCalled();
});

async function holdTrailer() {
  const browser = cdp();
  await browser.send("Fetch.enable", {
    patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
  });
  return () => browser.send("Fetch.disable");
}

async function respond() {
  await expect.poll(() => document.querySelector("iframe")).not.toBeNull();
  const frame = document.querySelector("iframe");
  if (!frame) throw Error("Missing trailer frame");
  // A real browser load event from an inert document, with no player or external request.
  frame.srcdoc = "<p>Fictional frame</p>";
  await expect
    .element(page.getByText("Use the speaker for sound. No video? Try YouTube."))
    .toBeVisible();
}

it.each([false, true])(
  "distinguishes the trailer frame, reopening and external choice with interaction consent %s",
  async (interactions) => {
    const { onView } = setup(undefined, interactions, [volume(6)]);
    const release = await holdTrailer();
    try {
      await button("Trailer · Journey 6").click();
      await respond();
      await button("Close trailer").click();
      await button("Play trailer").click();
      await respond();
      const link = page.getByRole("link", { name: "Watch on YouTube" });
      document.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
        },
        { once: true },
      );
      link.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      document.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
        },
        { once: true },
      );
      link.element().focus();
      await userEvent.keyboard("{Enter}");
      expect(onView.mock.calls.map(([v]) => v.kind)).toEqual(
        interactions
          ? [
              "action",
              "play",
              "trailer-frame",
              "trailer-replay",
              "trailer-frame",
              "trailer-external",
            ]
          : ["action"],
      );
    } finally {
      await release();
    }
  },
);

it("counts a trailer timeout once and treats retry before a frame response as a fresh request", async () => {
  const { onView } = setup(undefined, true, [volume(6)]);
  const release = await holdTrailer();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await button("Trailer · Journey 6").click();
    await respond();
    await button("Close trailer").click();
    await button("Play trailer").click();
    await expect.poll(() => document.querySelector("iframe")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(12000);
    await button("Retry trailer").click();
    await respond();
    await vi.advanceTimersByTimeAsync(12000);
    expect(onView.mock.calls.map(([v]) => v.kind)).toEqual([
      "action",
      "play",
      "trailer-frame",
      "trailer-replay",
      "trailer-timeout",
      "play",
      "trailer-frame",
    ]);
  } finally {
    vi.useRealTimers();
    await release();
  }
});

it("does not credit a scripted trailer request or its frame as an intentional play", async () => {
  const { onView } = setup(undefined, true, [volume(6)]);
  const release = await holdTrailer();
  try {
    button("Trailer · Journey 6")
      .element()
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await respond();
    await button("Close trailer").click();
    await button("Play trailer").click();
    await respond();
    expect(onView.mock.calls.map(([v]) => v.kind)).toEqual(["action", "play", "trailer-frame"]);
  } finally {
    await release();
  }
});

it("credits the selected category and spread for both a card and the next story", async () => {
  const onView = vi.fn<OnView>();
  const onRoster = vi.fn<OnRoster>();
  const picks: DiscoverCard[] = Array.from({ length: 18 }, (_, i) => ({
    ...volume(i + 1),
    themes: i % 2 ? ["Isekai"] : ["Mystery"],
  }));
  cleanup = mount(
    <DiscoverPage
      data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
      issue="current"
      onRoster={onRoster}
      onView={onView}
      add={vi.fn()}
      dismiss={vi.fn()}
    />,
  );
  await page.getByRole("tab", { name: "Isekai", exact: true }).click();
  await button("Next spread").click();
  const spread = { theme: "Isekai", page: 2 };
  await expect
    .poll(() => onRoster.mock.calls.at(-1)?.[1])
    .toMatchObject({
      kind: "revised",
      section: "picks",
      ids: [14, 16, 18],
      spread,
      filtered: true,
    });
  await page.getByRole("link", { name: "Journey 14", exact: true }).click();
  await button("Next story").click();
  await expect.element(story(16)).toBeVisible();
  expect(onView.mock.calls.map(([{ id, position, spread }]) => ({ id, position, spread }))).toEqual(
    [
      { id: 14, position: 1, spread },
      { id: 16, position: 2, spread },
    ],
  );
});
