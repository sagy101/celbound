import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../../show/components/catalog-fixture";
import { DiscoverPage } from "../DiscoverPage";
import type { DiscoverCard } from "../types";
import type { AddPick } from "../usePickActions";
import type { OnView } from "./observe";
import "../../../ui/tokens.css";

function volume(id: number): DiscoverCard {
  return {
    id,
    tmdbId: id + 100,
    title: "Journey " + String(id),
    banner: null,
    poster: null,
    trailer: null,
    premiere: null,
    score: 80,
    genres: [],
    services: [],
    why: "Mystery",
    inLibrary: false,
    wildcard: false,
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
function setup(id?: number) {
  if (id) history.replaceState(null, "", "#anime-" + String(id));
  const archive = Array.from({ length: 10 }, (_, i) => ({
    ...volume(i + 10),
    archiveIssue: "back-issue",
  }));
  const picks = [1, 2, 3].map(volume);
  const onView = vi.fn<OnView>();
  const archiveView = vi.fn<(issue: string, view: Parameters<OnView>[0]) => void>();
  const add = vi.fn<AddPick>().mockResolvedValue({ inserted: true });
  cleanup = mount(
    <DiscoverPage
      data={{
        season: "Fall",
        nextSeason: "Winter",
        picks,
        sequels: [],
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

it("excludes turns and plans outside the measured lists", async () => {
  const { onView, archiveView, add } = setup(4);
  await expect.element(story(4)).toBeVisible();
  await button("Next story").click();
  await expect.element(story(5)).toBeVisible();
  await button("Plan series").click();
  expect(add).toHaveBeenCalledExactlyOnceWith(105, 5);
  expect(onView).not.toHaveBeenCalled();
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
