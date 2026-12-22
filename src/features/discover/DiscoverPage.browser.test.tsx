import { createRoot, hydrateRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AddPick } from "./usePickActions";
import { DiscoverPage } from "./DiscoverPage";
import type { DiscoverCard, DiscoverData } from "./types";
import "../../ui/tokens.css";
function deferredSave() {
  let resolve: () => void = () => {
    throw new Error("Save not started");
  };
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise: promise.then(() => ({ inserted: true })), resolve };
}

const pick: DiscoverCard = {
  id: 2,
  tmdbId: 20,
  title: "Last Train",
  poster: null,
  banner: null,
  trailer: "https://www.youtube.com/watch?v=AtJMSUpG9GQ",
  genres: ["Adventure"],
  services: ["Crunchyroll"],
  premiere: "1 Jan 2027",
  score: 86,
  why: "Your library favours Adventure",
  wildcard: false,
  inLibrary: false,
};
const data: DiscoverData = {
  season: "Fall 2026",
  nextSeason: "Winter 2027",
  sequels: [],
  picks: [pick],
  upcoming: [
    { ...pick, id: 3, tmdbId: 30, title: "Blue Hour", services: ["Netflix"] },
    { ...pick, id: 4, tmdbId: 40, title: "Terminal" },
  ],
};
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("font-size");
});
function testHost() {
  const host = document.createElement("div");
  document.body.append(host);
  onTestFinished(() => {
    host.remove();
  });
  return host;
}
function testRoot() {
  const root = createRoot(testHost());
  onTestFinished(() => {
    root.unmount();
  });
  return root;
}
function show(d: DiscoverData, add: AddPick, dismiss: (id: number) => Promise<void>) {
  const root = testRoot();
  flushSync(() => {
    root.render(<DiscoverPage data={d} add={add} dismiss={dismiss} />);
  });
}
it.each([390, 1440])(
  "adds a pick, filters upcoming and dismisses exactly one title at %i",
  async (width) => {
    await page.viewport(width, 844);
    const add = vi.fn<AddPick>().mockResolvedValue({ inserted: true }),
      dismiss = vi.fn<(id: number) => Promise<void>>().mockResolvedValue(undefined);
    show(data, add, dismiss);
    await page.getByRole("button", { name: "Add Last Train" }).click();
    expect(add).toHaveBeenCalledWith(20, 2);
    await expect
      .element(page.getByRole("link", { name: "Open show · Last Train" }))
      .toHaveAttribute("href", "/show/20");
    await page.getByLabelText("Streaming service").selectOptions("Netflix");
    await expect.element(page.getByRole("heading", { name: "Terminal" })).not.toBeInTheDocument();
    const hide = page.getByRole("button", { name: "Not interested in Blue Hour" });
    const control = hide.element();
    control.scrollIntoView({ block: "end" });
    const box = control.getBoundingClientRect();
    const middle = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    expect(control.contains(middle)).toBe(true);
    await hide.click();
    expect(dismiss).toHaveBeenCalledWith(3, 30);
    await expect.element(page.getByRole("heading", { name: "Blue Hour" })).not.toBeInTheDocument();
  },
);
it("labels the exact pending action, reports failure, and retries", async () => {
  let reject: (e: Error) => void = (e) => {
    throw e;
  };
  const held = new Promise<{ inserted: boolean }>((_resolve, no) => {
    reject = no;
  });
  const add = vi.fn<AddPick>().mockReturnValueOnce(held).mockResolvedValue({ inserted: true });
  show(data, add, () => Promise.resolve());
  await page.getByRole("button", { name: "Add Last Train" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Adding Last Train…");
  await expect.element(page.getByRole("button", { name: "Adding Last Train…" })).toBeDisabled();
  expect(document.querySelector(".shelf-mark")).toBeNull();
  reject(new Error("Catalog unavailable"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Catalog unavailable");
  expect(document.querySelector(".shelf-mark")).toBeNull();
  await page.getByRole("button", { name: "Add Last Train" }).click();
  expect(add).toHaveBeenCalledTimes(2);
});

it.each([
  ["This pick has changed. Reload Discover and try again.", true],
  ["This sequel has changed. Reload Discover and try again.", true],
  ["The anime catalog has changed. Reload and try again.", true],
  ["Anime verification is unavailable. Try again later.", false],
  ["Set the TMDB read token to add shows.", false],
  ["This series has no confirmed anime match.", false],
] as const)("preserves useful guidance for Add · %s", async (message, reload) => {
  const add = vi.fn<AddPick>().mockRejectedValue(new Error(message));
  show(data, add, vi.fn());
  await page.getByRole("button", { name: "Add Last Train" }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent(message);
  expect(page.getByRole("button", { name: "Reload Discover" }).query() !== null).toBe(reload);
  expect(add).toHaveBeenCalledExactlyOnceWith(20, 2);
});

it("keeps an unexpected Add failure private and waits for other saves before offering reload", async () => {
  const other = deferredSave();
  const add = vi
    .fn<AddPick>()
    .mockReturnValueOnce(other.promise)
    .mockRejectedValueOnce(new Error("TMDB returned HTTP 500 for /internal/metadata"));
  show(data, add, vi.fn());
  await page.getByRole("button", { name: "Add Blue Hour" }).click();
  await page.getByRole("button", { name: "Add Last Train" }).click();
  const alert = page.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toBe(
    "Could not add Last Train. Reload Discover and try again.",
  );
  const reload = page.getByRole("button", { name: "Reload Discover" });
  await expect.element(reload).not.toBeInTheDocument();
  other.resolve();
  await expect.element(reload, { timeout: 1000 }).toBeVisible();
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect.element(reload).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Add Last Train" })).toBeEnabled();
  expect(add).toHaveBeenCalledTimes(2);
});

const waitingPoster =
  "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>');

it("identifies the same destination on the loading cover and title before and after Add", async () => {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(
    () => new Promise(() => undefined),
  );
  show(
    { ...data, picks: [{ ...pick, poster: waitingPoster }] },
    () => Promise.resolve({ inserted: true }),
    vi.fn(),
  );
  const cover = page.getByRole("link", { name: "Open story · Celbound Last Train" });
  const title = page.getByRole("link", { name: "Last Train", exact: true });
  const artwork = cover.element();
  expect.soft(artwork.getAttribute("href")).toBe("#anime-2");
  expect.soft(artwork.textContent).not.toContain("Open story");
  expect.soft(artwork.getAttribute("aria-haspopup")).toBe("dialog");
  await page.getByRole("button", { name: "Add Last Train" }).click();
  await expect.element(title).toHaveAttribute("href", "/show/20");
  expect.soft(artwork.getAttribute("href")).toBe("/show/20");
  expect(artwork.getAttribute("aria-label")).toBe("Open show · Celbound Last Train");
  expect(artwork.hasAttribute("aria-haspopup")).toBe(false);
  expect(artwork.textContent).not.toContain("Open story");
  const navigate = vi.fn((event: MouseEvent) => {
    const native = !event.defaultPrevented && event.isTrusted && event.target === artwork;
    event.preventDefault();
    return native;
  });
  document.addEventListener("click", navigate, { once: true });
  await userEvent.click(artwork);
  expect(navigate).toHaveReturnedWith(true);
});

it.each([true, false])(
  "recovers from poster failure and respects moved focus, cover focused %s",
  async (focused) => {
    let fail!: () => void;
    const held = new Promise<void>((_, reject) => {
      fail = () => {
        reject(new DOMException("Failed", "EncodingError"));
      };
    });
    vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(held);
    show({ ...data, picks: [{ ...pick, poster: waitingPoster }] }, vi.fn(), vi.fn());
    const cover = page.getByRole("link", { name: "Open story · Celbound Last Train" });
    const add = page.getByRole("button", { name: "Add Last Train" });
    cover.element().focus();
    if (!focused) add.element().focus();
    fail();
    await expect.element(cover).not.toBeInTheDocument();
    await expect
      .element(focused ? page.getByRole("link", { name: "Last Train" }) : add, { timeout: 800 })
      .toHaveFocus();
  },
);

it("lets the reader tilt only the featured cover and keeps the pick controls separate", async () => {
  const poster =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="180"><rect width="128" height="180" fill="coral" /></svg>',
    );
  show(
    {
      ...data,
      picks: [
        { ...pick, poster, banner: poster },
        { ...pick, id: 7, tmdbId: 17, title: "Another series", poster },
      ],
    },
    vi.fn(),
    vi.fn(),
  );
  const cover = page.getByRole("link", { name: "Open story · Celbound Last Train" });
  await expect.element(cover, { timeout: 2500 }).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Last Train" })).toBeEnabled();
  expect(page.getByRole("link", { name: /Open story · Celbound/ }).all()).toHaveLength(1);
  cover.element().focus();
  await userEvent.keyboard("{ArrowLeft}{Tab}");
  expect(cover.element().style.getPropertyValue("--key-y")).toBe("0rad");
});

it("keeps the title treatment when the featured poster fails without a banner", async () => {
  show({ ...data, picks: [{ ...pick, poster: "data:image/png;base64,AAAA" }] }, vi.fn(), vi.fn());
  const plate = document.querySelector(".discover-lead .discover-plate");
  await expect.poll(() => plate?.querySelector("button, img")).toBeNull();
  expect(plate?.textContent).toBe("Last Train");
  await expect.element(page.getByRole("button", { name: "Add Last Train" })).toBeEnabled();
  const link = page.getByRole("link", { name: "Last Train" });
  const card = link.element().closest("article");
  if (!card) throw Error("Missing pick");
  await link.click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect.poll(() => dialog.element().querySelector("img")).toBeNull();
  const paper = dialog.element().querySelector(".story-plate");
  if (!paper) throw Error("Missing page");
  expect.soft(getComputedStyle(paper).backgroundColor).toBe(getComputedStyle(card).backgroundColor);
  await userEvent.keyboard("{Escape}");
  await expect.element(link).toHaveFocus();
});

it("allows separate actions while protecting each pick and respecting moved focus", async () => {
  const held = deferredSave();
  const add = vi.fn(() => held.promise);
  show(data, add, () => Promise.resolve());
  const first = page.getByRole("button", { name: "Add Last Train" });
  first.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("button", { name: "Not interested in Last Train" }))
    .toBeDisabled();
  const hide = page.getByRole("button", { name: "Not interested in Blue Hour" });
  await expect.element(hide).toBeEnabled();
  hide.element().focus();
  await userEvent.keyboard("{Enter}");
  const next = page.getByRole("button", { name: "Add Terminal" });
  await expect.element(next).toHaveFocus();
  held.resolve();
  await expect.element(page.getByRole("link", { name: "Open show · Last Train" })).toBeVisible();
  await expect.element(next).toHaveFocus();
  expect(add).toHaveBeenCalledOnce();
  await expect.element(page.getByText("Blue Hour hidden", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Last Train added to your library", { exact: true }))
    .toBeVisible();
});

it("keeps keyboard focus on the new Open show link when the add finishes", async () => {
  const held = deferredSave();
  show(data, () => held.promise, vi.fn());
  page.getByRole("button", { name: "Add Last Train" }).element().focus();
  await userEvent.keyboard("{Enter}");
  held.resolve();
  await expect.element(page.getByRole("link", { name: "Open show · Last Train" })).toHaveFocus();
});

it("keeps a working banner when the poster cannot be displayed", async () => {
  const banner =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>');
  show(
    { ...data, picks: [{ ...pick, banner, poster: "data:image/png;base64,AAAA" }] },
    vi.fn(),
    vi.fn(),
  );
  const plate = document.querySelector(".discover-lead .discover-plate");
  await expect.poll(() => plate?.querySelector("button")).toBeNull();
  expect(plate?.querySelector("img")?.src).toBe(banner);
});

it("keeps focus at the section when the only remaining pick is still saving", async () => {
  const held = deferredSave();
  show(
    data,
    () => held.promise,
    () => Promise.resolve(),
  );
  page.getByRole("button", { name: "Add Blue Hour" }).element().focus();
  await userEvent.keyboard("{Enter}");
  page.getByRole("button", { name: "Not interested in Terminal" }).element().focus();
  await userEvent.keyboard("{Enter}");
  const section = page.getByRole("heading", { name: "Upcoming" });
  await expect.element(section, { timeout: 800 }).toHaveFocus();
  held.resolve();
  await expect.element(page.getByRole("link", { name: "Open show · Blue Hour" })).toBeVisible();
  await expect.element(section).toHaveFocus();
});

it.each(["claude", "unavailable", "local"] as const)(
  "reports the actual source of seasonal ranking with %s",
  (ranking) => {
    show({ ...data, ranking }, vi.fn(), vi.fn());
    expect(page.getByText("Ranked with Claude", { exact: true }).all()).toHaveLength(
      ranking === "claude" ? 1 : 0,
    );
    expect(page.getByText(/Using local picks/).all()).toHaveLength(
      ranking === "unavailable" ? 1 : 0,
    );
  },
);
it("keeps the volume caption with the correct artwork when the featured pick changes", async () => {
  const poster =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="250" height="370"><rect width="250" height="370" fill="navy"/></svg>',
    );
  show(
    {
      ...data,
      picks: [
        { ...pick, poster },
        { ...pick, poster, title: "Morning Light", id: 22, tmdbId: 303 },
      ],
    },
    vi.fn(),
    () => Promise.resolve(),
  );
  const cover = () => document.querySelector(".key-visual");
  expect(cover()?.textContent).toContain("Last Train");
  await page.getByRole("button", { name: "Not interested in Last Train" }).click();
  await expect.poll(() => cover()?.textContent).toContain("Morning Light");
});

it.each([
  [320, 200],
  [360, 100],
  [360, 200],
  [1440, 100],
] as const)(
  "prints one legible title on a missing poster card at %ipx and %i percent text",
  async (width, scale) => {
    await page.viewport(width, 800);
    document.documentElement.style.fontSize = String(scale) + "%";
    const title = "Night crossing";
    show({ ...data, upcoming: [{ ...pick, id: 11, title }] }, vi.fn(), vi.fn());
    // Use the same inset as the signed-in shell.
    const reader = document.querySelector<HTMLElement>(".discover-page");
    if (!reader) throw Error("Missing Discover");
    reader.style.marginInline = "16px";
    await document.fonts.ready;
    const link = page.getByRole("link", { name: title });
    const card = link.element().closest("article");
    if (!card) throw Error("Missing pick");
    expect(card.innerText.match(/Night crossing/g)).toHaveLength(1);
    const text = link.element().lastChild;
    if (!(text instanceof Text)) throw Error("Missing title");
    const word = document.createRange();
    word.setStart(text, title.indexOf("crossing"));
    word.setEnd(text, title.length);
    expect(word.getClientRects()).toHaveLength(1);
    link.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(link).toHaveFocus();
  },
);

it("prints a title when the browser rejected the poster before hydration", async () => {
  await page.viewport(360, 800);
  const host = testHost();
  const view = (
    <DiscoverPage
      data={{
        ...data,
        upcoming: [{ ...pick, id: 11, title: "Night Train", poster: "data:image/png;base64,AAAA" }],
      }}
      add={vi.fn()}
      dismiss={vi.fn()}
    />
  );
  const markup = document.createElement("div");
  const prerender = createRoot(markup);
  try {
    flushSync(() => {
      prerender.render(view);
    });
    host.innerHTML = markup.innerHTML;
  } finally {
    prerender.unmount();
  }
  const plate = host.querySelector(".discover-card:not(.discover-lead) .discover-plate");
  const img = plate?.querySelector("img");
  if (!img) throw Error("Expected a poster");
  img.scrollIntoView();
  await expect(img.decode()).rejects.toThrow();
  await new Promise<void>((done) =>
    requestAnimationFrame(() => {
      done();
    }),
  );
  await document.fonts.ready;
  const before = plate?.querySelector("a")?.getBoundingClientRect();
  const root = hydrateRoot(host, view);
  onTestFinished(() => {
    root.unmount();
  });
  await expect.poll(() => plate?.querySelector("img"), { timeout: 1000 }).toBeNull();
  const link = page.getByRole("link", { name: "Night Train" });
  const card = link.element().closest("article");
  if (!card) throw Error("Missing pick");
  expect(card.innerText.match(/Night Train/g)).toHaveLength(1);
  const hit = plate?.querySelector("a");
  if (!before || !hit) throw Error("Missing poster entry");
  expect(document.elementFromPoint(before.x + before.width / 2, before.y + before.height / 2)).toBe(
    hit,
  );
  await userEvent.click(hit);
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(link, { timeout: 800 }).toHaveFocus();
});
it("distinguishes worldwide services from regional offers", () => {
  show(data, vi.fn(), vi.fn());
  expect(page.getByRole("article").elements()[0]?.textContent).toContain("Worldwide · Crunchyroll");
});

it("opens a story from the cover, shows the reason, and returns without voting", async () => {
  const add = vi.fn(),
    dismiss = vi.fn();
  const poster =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"/>');
  show({ ...data, picks: [{ ...pick, poster }] }, add, dismiss);
  const book = page.getByRole("link", { name: "Open story · Celbound Last Train" });
  await book.click();
  const dialog = page.getByRole("dialog", { name: "Last Train" });
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("86% on AniList");
  expect(dialog.element().textContent).toContain(pick.why);
  expect(document.querySelector("iframe")).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(book).toHaveFocus();
  expect(add).not.toHaveBeenCalled();
  expect(dismiss).not.toHaveBeenCalled();
});

it("opens an upcoming story beyond the first six from a direct link", async () => {
  const previous = location.href;
  history.replaceState(null, "", "#anime-16");
  try {
    show(
      {
        ...data,
        upcoming: Array.from({ length: 7 }, (_, i) => ({
          ...pick,
          id: 10 + i,
          tmdbId: 100 + i,
          title: "Chapter " + String(i + 1),
        })),
      },
      vi.fn(),
      vi.fn(),
    );
    await expect
      .element(page.getByRole("dialog", { name: "Chapter 7" }), { timeout: 800 })
      .toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  } finally {
    history.replaceState(null, "", previous);
  }
});

it("brings a newly opened player into view in a long story and stops it on departure", async () => {
  await page.viewport(390, 530);
  show(
    { ...data, picks: [{ ...pick, why: "A very long review. ".repeat(120) }] },
    vi.fn(),
    vi.fn(),
  );
  await page.getByRole("link", { name: "Last Train", exact: true }).click();
  const play = page.getByRole("button", { name: "Play trailer" });
  play.element().scrollIntoView({ block: "end" });
  await play.click();
  const player = () => document.querySelector("iframe");
  await expect
    .poll(() => player()?.getBoundingClientRect().bottom ?? Infinity, { timeout: 900 })
    .toBeLessThanOrEqual(innerHeight);
  await expect.element(page.getByRole("link", { name: "Watch on YouTube" })).toBeVisible();
  page.getByRole("dialog").element().scrollTo({ top: 0, behavior: "instant" });
  await expect.poll(player).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("opens a muted screening from a card, then stops on Escape and returns focus", async () => {
  show(data, vi.fn(), vi.fn());
  const open = page.getByRole("button", { name: "Trailer · Last Train" });
  await expect.element(open, { timeout: 750 }).toBeVisible();
  expect(document.querySelector("iframe")).toBeNull();
  await open.click();
  await expect.element(page.getByRole("dialog", { name: "Last Train" })).toBeVisible();
  expect(document.querySelector("iframe")?.src).toMatch(
    /youtube-nocookie\.com\/embed\/AtJMSUpG9GQ\?.*mute=1/,
  );
  await expect.element(page.getByText(/speaker for sound/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
  expect(document.querySelector("iframe")).toBeNull();
  await page.getByRole("link", { name: "Last Train", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Play trailer" })).toBeVisible();
  expect(document.querySelector("iframe")).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("reports deliberate upcoming and seasonal actions independently of tracking", async () => {
  const root = testRoot();
  const view = vi.fn();
  const save = vi.fn<AddPick>().mockResolvedValue({ inserted: true });
  flushSync(() => {
    root.render(<DiscoverPage data={data} onView={view} add={save} dismiss={vi.fn()} />);
  });
  await page.getByRole("button", { name: "Add Blue Hour" }).click();
  await page.getByRole("button", { name: "Add Last Train" }).click();
  expect(view.mock.calls).toEqual([
    [{ id: 3, section: "upcoming", lead: false, position: 1, kind: "action" }],
    [{ id: 2, lead: true, position: 1, kind: "action" }],
  ]);
  expect(save).toHaveBeenCalledWith(20, 2);
});

it.each([390, 1440])("opens the whole jacket and keeps its controls clear at %i", async (width) => {
  await page.viewport(width, 844);
  const poster =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"/>');
  const write = vi.fn();
  show(
    { ...data, picks: [{ ...pick, poster, trailer: null, why: "A long story. ".repeat(140) }] },
    write,
    write,
  );
  const book = page.getByRole("link", { name: "Open story · Celbound Last Train" });
  book.element().focus();
  await userEvent.keyboard("{Enter}");
  const dialog = page.getByRole("dialog", { name: "Last Train" });
  await expect.element(dialog).toBeVisible();
  const spread = dialog.element();
  const image = spread.querySelector("img");
  if (!image) throw Error("Expected an illustrated preview");
  await image.decode();
  const close = page.getByRole("button", { name: "Close", exact: true }).element();
  function checkClose() {
    const box = close.getBoundingClientRect();
    expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(close);
  }
  checkClose();
  for (const turn of spread.getAnimations({ subtree: true })) turn.finish();
  const style = getComputedStyle(image);
  const artWidth =
    image.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const artHeight =
    image.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  expect.soft(artWidth / artHeight).toBeCloseTo(image.naturalWidth / image.naturalHeight, 2);
  const frame = image.getBoundingClientRect();
  expect.soft(frame.top).toBeGreaterThanOrEqual(spread.getBoundingClientRect().top);
  expect.soft(frame.bottom).toBeLessThanOrEqual(spread.getBoundingClientRect().bottom);
  expect.soft(frame.height).toBeGreaterThan((width < 721 ? 0.2 : 0.5) * innerHeight);
  spread.scrollTop = spread.scrollHeight;
  expect(spread.scrollTop).toBeGreaterThan(0);
  if (width >= 721)
    expect.soft(Math.abs(image.getBoundingClientRect().y - frame.y)).toBeLessThan(1);
  checkClose();
  await userEvent.keyboard("{Escape}");
  await expect.element(book).toHaveFocus();
  expect(write).not.toHaveBeenCalled();
});

it.each([320, 390, 1440])(
  "offers distinct, readable controls on each pick at %i",
  async (width) => {
    await page.viewport(width, 844);
    show(data, vi.fn(), vi.fn());
    await document.fonts.ready;
    for (const label of [
      "Add Last Train",
      "Trailer · Last Train",
      "Not interested in Last Train",
    ]) {
      const action = page.getByRole("button", { name: label, exact: true });
      await action.hover();
      const el = action.element();
      const box = el.getBoundingClientRect();
      expect.soft(box.height).toBeGreaterThanOrEqual(44);
      expect.soft(box.right).toBeLessThanOrEqual(width);
      const style = getComputedStyle(el);
      expect.soft(style.textDecorationLine).not.toContain("underline");
      expect
        .soft(style.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(style.borderTopWidth) > 0)
        .toBe(true);
      expect
        .soft(el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)))
        .toBe(true);
    }
  },
);

it.each(["direct", "story"])(
  "seats a confirmed %s volume at Open show and on its named receipt",
  async (source) => {
    const added = vi.fn(() => Promise.resolve({ inserted: true }));
    show(data, added, vi.fn());
    expect(document.querySelector(".shelf-mark")).toBeNull();
    if (source === "story") {
      await page.getByRole("link", { name: "Last Train", exact: true }).click();
      await page.getByRole("button", { name: "Plan series" }).click();
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    } else await page.getByRole("button", { name: "Add Last Train" }).click();
    const link = page.getByRole("link", { name: "Open show · Last Train" });
    await expect.element(link).toBeVisible();
    const status = page.getByRole("status");
    await expect.element(status).toHaveTextContent("Last Train added to your library");
    expect(link.element().querySelector(".shelf-mark")).not.toBeNull();
    expect(status.element().querySelector(".shelf-mark")).not.toBeNull();
    for (const parent of [link.element(), status.element()]) {
      const spine = parent.querySelector(".shelf-mark g");
      if (!spine) throw Error("No new volume");
      expect(getComputedStyle(spine).animationName).not.toBe("none");
    }
    expect(added).toHaveBeenCalledOnce();
  },
);

it("opens a series added in a second tab without awarding another volume", async () => {
  show(data, () => Promise.resolve({ inserted: false }), vi.fn());
  await page.getByRole("button", { name: "Add Last Train" }).click();
  await expect.element(page.getByRole("link", { name: "Open show · Last Train" })).toBeVisible();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Last Train is already in your library");
  expect(document.querySelector(".shelf-mark")).toBeNull();
});

it("keeps the new volume and the controls readable when the title is long", async () => {
  await page.viewport(320, 844);
  const title =
    "The Long Way Back to the Last Train Home and All the Places We Left Behind in This World We Used to Know";
  show(
    { ...data, picks: [{ ...pick, title, trailer: null }] },
    () => Promise.resolve({ inserted: true }),
    vi.fn(),
  );
  await document.fonts.ready;
  // Start with the dismissal row exactly where a bottom receipt would cover it.
  const action = page.getByRole("button", { name: "Not interested in " + title }).element();
  await page.viewport(320, Math.round(action.getBoundingClientRect().top + 130));
  await page.getByRole("button", { name: "Add " + title }).click();
  const link = page.getByRole("link", { name: "Open show · " + title });
  await expect.element(link).toBeVisible();
  const status = page.getByRole("status");
  await expect.element(status).toHaveTextContent(title + " added to your library");
  expect(status.element().getBoundingClientRect().height).toBeLessThan(90);
  const rect = action.getBoundingClientRect();
  expect(
    action.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
  ).toBe(true);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

it.each([320, 1000])(
  "keeps other actions under the pointer across an instant save at %i",
  async (width) => {
    await page.viewport(width, 844);
    show(
      { ...data, picks: [{ ...pick, trailer: null }] },
      () => Promise.resolve({ inserted: true }),
      vi.fn(),
    );
    await document.fonts.ready;
    const dismiss = page.getByRole("button", { name: "Not interested in Last Train" }).element();
    // The permanent category strip can put the control below the viewport.
    dismiss.scrollIntoView({ block: "center", behavior: "instant" });
    const before = dismiss.getBoundingClientRect();
    await page.getByRole("button", { name: "Add Last Train" }).click();
    await expect.element(page.getByRole("link", { name: "Open show · Last Train" })).toBeVisible();
    const after = dismiss.getBoundingClientRect();
    expect(Math.abs(before.x - after.x)).toBeLessThan(1);
    expect(Math.abs(before.y - after.y)).toBeLessThan(1);
  },
);

it("keeps each season label beside or below its heading at double text size", async () => {
  await page.viewport(320, 680);
  const root = document.documentElement;
  const previous = root.style.fontSize;
  root.style.fontSize = "200%";
  try {
    show(data, vi.fn(), vi.fn());
    await document.fonts.ready;
    for (const season of [data.season, data.nextSeason]) {
      const label = page.getByText(season, { exact: true }).element();
      const title = label.previousElementSibling;
      const header = label.parentElement;
      if (!title || !header) throw Error("Missing season heading");
      const area = header.getBoundingClientRect(),
        name = title.getBoundingClientRect(),
        date = label.getBoundingClientRect();
      expect(name.right).toBeLessThanOrEqual(area.right);
      expect(date.right).toBeLessThanOrEqual(area.right);
      expect(date.left >= name.right || date.top >= name.bottom).toBe(true);
    }
  } finally {
    root.style.fontSize = previous;
  }
});

it("keeps the right edge of each title tappable even when the story name wraps", async () => {
  const longTitle = "The Traveller Who Waited Past Midnight";
  show({ ...data, picks: [{ ...pick, title: longTitle }] }, vi.fn(), vi.fn());
  const reader = document.querySelector<HTMLElement>(".discover-page");
  if (!reader) throw Error("Missing Discover");
  reader.style.width = "328px";
  for (const title of [longTitle, "Blue Hour"]) {
    const link = page.getByRole("link", { name: title, exact: true });
    const el = link.element();
    const actions = el.closest("article")?.querySelector(".discover-actions");
    if (!actions) throw Error("Missing action row");
    el.scrollIntoView({ block: "center" });
    const box = el.getBoundingClientRect();
    const right = actions.getBoundingClientRect().right;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(el.contains(document.elementFromPoint(right - 5, box.y + box.height / 2))).toBe(true);
    await expect.element(link).toHaveAttribute("aria-haspopup", "dialog");
    await userEvent.click(el);
    await expect.element(page.getByRole("dialog", { name: title })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(link).toHaveFocus();
  }
});

it("keeps keyboard turns usable when a background save retires the focused story action", async () => {
  const root = testRoot();
  const next = { ...pick, id: 12, tmdbId: 120, title: "Night crossing" };
  function draw(tracked: number[]) {
    flushSync(() => {
      root.render(
        <DiscoverPage
          data={{ ...data, picks: [pick, next] }}
          eligibility={{ tracked, dropped: [], dismissed: [] }}
          add={vi.fn()}
          dismiss={vi.fn()}
        />,
      );
    });
  }
  draw([]);
  await page.getByRole("link", { name: pick.title, exact: true }).click();
  page.getByRole("button", { name: "Plan series" }).element().focus();
  draw([pick.tmdbId]);
  await expect.element(page.getByText("Hidden from Discover")).toBeVisible();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("dialog", { name: next.title })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("link", { name: next.title, exact: true })).toHaveFocus();
});

it("does not credit a spread of local additions to Claude", async () => {
  const picks = Array.from({ length: 12 }, (_, i) => ({
    ...pick,
    title: "Winter " + String(i + 1),
    id: i + 10,
    tmdbId: i + 100,
    ...(i >= 6 && { localFill: true as const }),
  }));
  show({ ...data, ranking: "claude", picks }, vi.fn<AddPick>(), () => Promise.resolve());
  const badge = page.getByText("Ranked with Claude", { exact: true });
  await expect.element(badge).toBeVisible();
  await page.getByRole("button", { name: "Next spread" }).click();
  await expect
    .element(page.getByRole("heading", { name: "Winter 7", exact: true }))
    .toBeInTheDocument();
  await expect.element(badge).not.toBeInTheDocument();
});
