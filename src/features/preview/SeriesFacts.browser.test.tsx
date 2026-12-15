import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { SearchPage } from "../search/SearchPage";
import { Story } from "./Story";
import "../../ui/tokens.css";

const info = {
  title: "Last Train",
  original: "Last Train",
  overview: "A young apprentice leaves home.",
  genres: ["Adventure"],
  status: "Returning Series",
  poster: null,
  backdrop: null,
  year: "2019",
  seasons: 2,
  episodes: 13,
  seasonCounts: [
    { season: 1, episodes: 12 },
    { season: 3, episodes: 1 },
  ],
  inLibrary: false,
};
const story = page.getByRole("dialog");
let cleanup: () => void;
afterEach(() => {
  cleanup();
});

function open(details = info, premiere: string | null = null) {
  const read = vi.fn(() => Promise.resolve(details));
  const add = vi.fn();
  cleanup = mount(
    <Story
      id={4}
      releaseId={9}
      poster={null}
      title="Last Train Part 2"
      premiere={premiere}
      close={vi.fn()}
      read={read}
    >
      <button onClick={add}>Plan series</button>
    </Story>,
  );
  return { read, add };
}

it.each([320, 390, 1440])(
  "keeps the series year and numbering separate from an undated release at %i",
  async (width) => {
    await page.viewport(width, 568);
    const { read, add } = open();
    await expect.element(story.getByText(info.overview)).toBeVisible();
    const dialog = story.element();
    expect(dialog.textContent.split("Plan series")[0]).not.toContain("2019");
    await expect.element(story.getByText("Release date unknown")).toBeVisible();
    await expect.element(story.getByText("TMDB · 2019 · Returning Series")).toBeVisible();
    await expect.element(story.getByText("2 seasons · 13 episodes")).toBeVisible();
    const guide = story.getByText("Episodes by season");
    await expect.element(guide).toBeVisible();
    const toggle = guide.element();
    expect(toggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    toggle.focus();
    const box = toggle.getBoundingClientRect();
    expect(
      toggle.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    ).toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect.element(story.getByText("Season 1"), { timeout: 800 }).toBeVisible();
    await expect.element(story.getByText("12 episodes")).toBeVisible();
    await expect.element(story.getByText("Season 3")).toBeVisible();
    await expect.element(story.getByText("1 episode", { exact: true })).toBeVisible();
    expect(dialog.textContent).not.toContain("Season 2");
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await userEvent.keyboard(" ");
    await expect.element(story.getByText("Season 3")).not.toBeVisible();
    await expect.element(guide).toHaveFocus();
    expect(read).toHaveBeenCalledExactlyOnceWith(4);
    expect(add).not.toHaveBeenCalled();
  },
);

it("does not present the sum of published counts as a complete run", async () => {
  open(
    {
      ...info,
      episodes: 12,
      seasonCounts: [
        { season: 1, episodes: 12 },
        { season: 2, episodes: 0 },
      ],
    },
    "Oct 2026",
  );
  await expect.element(story.getByText(info.overview)).toBeVisible();
  await expect.element(story.getByText("Release · Oct 2026")).toBeVisible();
  await expect
    .element(story.getByText("2 seasons · Episode counts incomplete"), { timeout: 800 })
    .toBeVisible();
  await story.getByText("Episodes by season").click();
  await expect.element(story.getByText("Count unknown")).toBeVisible();
  expect(story.element().textContent).not.toContain("0 episodes");
});

it.each([
  [0, "Season and episode counts unknown"],
  [1, "1 season · Episode count unknown"],
] as const)(
  "keeps the series date and an honest summary for %i season listings",
  async (seasons, summary) => {
    cleanup = mount(
      <Story
        id={4}
        title={info.title}
        poster={null}
        close={vi.fn()}
        read={() =>
          Promise.resolve({
            ...info,
            seasons,
            episodes: 0,
            seasonCounts: seasons ? [{ season: 1, episodes: 0 }] : [],
          })
        }
      >
        <button>Add to library</button>
      </Story>,
    );
    await expect.element(story.getByText("2019", { exact: true })).toBeVisible();
    await expect.element(story.getByText(summary)).toBeVisible();
    await expect.element(story.getByText("Episodes by season")).not.toBeInTheDocument();
    expect(story.element().textContent).not.toContain("Release date");
  },
);

it.each([
  [1440, 740, "2019-01-02"],
  [390, 844, "2019-01-02"],
  [1440, 740, null],
  [390, 844, null],
] as const)(
  "keeps Add under the pointer while Search details arrive at %i × %i with %s",
  async (width, height, firstAirDate) => {
    await page.viewport(width, height);
    const details = {
      ...info,
      status: "Ended",
      episodes: 24,
      seasonCounts: [
        { season: 1, episodes: 12 },
        { season: 2, episodes: 12 },
      ],
      overview:
        "The ferry crossed at midnight. A lone apprentice watches the tide turn before the lights on the pier go out.",
    };
    const hit = {
      tmdbId: 4,
      name: info.title,
      posterPath: null,
      firstAirDate,
      inLibrary: false,
    };
    let resolve!: (data: typeof details) => void;
    const promise = new Promise<typeof details>((done) => {
      resolve = done;
    });
    const add = vi.fn();
    const url = location.href;
    const unmount = mount(
      <SearchPage
        shows={[]}
        search={() => Promise.resolve([hit])}
        read={() => promise}
        preview={() => Promise.resolve([])}
        add={add}
      />,
    );
    cleanup = () => {
      unmount();
      history.replaceState(null, "", url);
    };
    await page.getByRole("searchbox").fill(info.title);
    const link = page.getByRole("link", { name: /Last Train/ });
    await link.click();
    await expect.element(story.getByText("Opening the story…")).toBeVisible();
    await document.fonts.ready;
    const button = story.getByRole("button", { name: "Add to library" });
    const before = button.element().getBoundingClientRect();
    const x = before.x + before.width / 2;
    const y = before.y + before.height / 2;
    const underPointer = () => button.element().contains(document.elementFromPoint(x, y));
    expect(underPointer()).toBe(true);
    resolve(details);
    await expect.element(story.getByText(details.overview)).toBeVisible();
    expect(underPointer()).toBe(true);
    expect(button.element().getBoundingClientRect().top).toBe(before.top);
    await userEvent.keyboard("{Escape}");
    await expect.element(link).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(story.getByText(details.overview)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(link).toHaveFocus();
    expect(add).not.toHaveBeenCalled();
  },
);

it.each([0, 100])(
  "shows the first season comparison at the foot of a preview after a %i ms transition delay",
  async (delay) => {
    await page.viewport(390, 460);
    const { read, add } = open();
    const guide = story.getByText("Episodes by season");
    await expect.element(guide).toBeVisible();
    await document.fonts.ready;
    const sheet = story.element();
    const toggle = guide.element();
    // A busy renderer can paint the same collapsed geometry for several frames.
    if (delay) {
      const style = document.createElement("style");
      style.textContent =
        ".story-seasons::details-content { transition-delay: " + String(delay) + "ms, 0ms; }";
      sheet.append(style);
    }
    toggle.scrollIntoView({ block: "end" });
    const bottom = sheet.getBoundingClientRect().bottom;
    expect(toggle.getBoundingClientRect().bottom).toBeCloseTo(bottom, 0);
    await guide.click();
    const last = story.getByText("1 episode", { exact: true });
    await expect.element(last).toBeVisible();
    await expect
      .poll(() => last.element().getBoundingClientRect().bottom, { timeout: 900 })
      .toBeLessThanOrEqual(bottom);
    for (const el of [
      story.getByRole("button", { name: "Plan series" }).element(),
      toggle,
      last.element(),
    ]) {
      const rect = el.getBoundingClientRect();
      expect(
        el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
      ).toBe(true);
    }
    await expect.element(guide).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect.element(last).not.toBeVisible();
    expect(read).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
  },
);

it.each(["outside", "description"])(
  "ignores a release on Plan that began on %s",
  async (origin) => {
    const { add } = open();
    await expect.element(story.getByText(info.overview)).toBeVisible();
    const plan = story.getByRole("button", { name: "Plan series" });
    if (origin === "description")
      story
        .getByText(info.overview)
        .element()
        .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    // Mobile browsers hit-test again for a compatibility click as the sheet moves.
    plan
      .element()
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(add).not.toHaveBeenCalled();
    await plan.click();
    expect(add).toHaveBeenCalledOnce();
  },
);
