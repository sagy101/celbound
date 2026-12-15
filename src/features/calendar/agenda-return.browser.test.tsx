import { flushSync } from "react-dom";
import { useState } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { EntryMemory } from "../../ui/entry-memory";
import { episode, mount, series } from "../show/components/catalog-fixture";
import { Calendar } from "./Calendar";
import "../../ui/tokens.css";

const date = "2026-10-08";
const schedule = [
  series("Departure", {
    episodes: [
      episode(1, { airDate: date }),
      episode(2, { airDate: date }),
      episode(3, { airDate: date }),
    ],
  }),
];
const button = (name: string) => page.getByRole("button", { name, exact: true });

it.each(["rescheduled", "removed", "empty", "moved on"])(
  "restores the October agenda after a late response · %s",
  async (caseName) => {
    let finish!: (shows: typeof schedule) => void;
    const pending = new Promise<typeof schedule>((resolve) => {
      finish = resolve;
    });
    const load = vi
      .fn<() => Promise<typeof schedule>>()
      .mockResolvedValueOnce(schedule)
      .mockReturnValue(pending);
    function Reader() {
      const [opened, setOpened] = useState(false);
      return (
        <EntryMemory entry="calendar">
          {opened ? (
            <button
              onClick={() => {
                setOpened(false);
              }}
            >
              Return
            </button>
          ) : (
            <div
              onClick={(e) => {
                if (!(e.target instanceof Element) || !e.target.closest("a[data-airing]")) return;
                e.preventDefault();
                setOpened(true);
              }}
            >
              <Calendar today="2026-12-14" shows={[]} load={load} />
            </div>
          )}
        </EntryMemory>
      );
    }
    onTestFinished(mount(<Reader />));
    await button("Month").click();
    await button("Previous month").click();
    await button("Previous month").click();
    const opening = page.getByRole("link", { name: /Chapter 2/ });
    await expect.element(opening).toBeVisible();
    opening.element().focus();
    await userEvent.keyboard("{Enter}");
    await button("Return").click();
    await expect.element(page.getByText("Loading air dates…")).toBeVisible();
    if (caseName === "moved on") {
      const month = button("Month").element();
      if (!(month instanceof HTMLButtonElement)) throw Error("Missing month button");
      month.focus();
      month.blur();
    }
    finish(
      caseName === "empty"
        ? []
        : [
            series("Departure", {
              episodes: [
                episode(1, { airDate: date }),
                episode(3, { airDate: date }),
                ...(caseName === "removed" ? [] : [episode(2, { airDate: "2026-10-09" })]),
              ],
            }),
          ],
    );
    await expect.element(page.getByText("Loading air dates…")).not.toBeInTheDocument();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    if (caseName === "moved on") expect(document.activeElement).toBe(document.body);
    else if (caseName === "empty")
      expect(page.getByRole("heading", { name: "October 2026" }).element()).toHaveFocus();
    else
      expect(
        page
          .getByRole("link", { name: caseName === "rescheduled" ? /Chapter 2/ : /Chapter 3/ })
          .element(),
      ).toHaveFocus();
  },
);

it.each(["refresh", "Back"])(
  "keeps the weekly entry on its spread after an earlier episode appears on %s",
  async (action) => {
    const opening = episode(1, { airDate: "2026-12-21" });
    const earlier = episode(2, { airDate: "2026-12-17" });
    let update!: () => void;
    function Reader() {
      const [opened, setOpened] = useState(false);
      const [changed, setChanged] = useState(false);
      update = () => {
        setChanged(true);
      };
      return (
        <EntryMemory entry="cover">
          {opened ? (
            <button
              onClick={() => {
                setOpened(false);
              }}
            >
              Return
            </button>
          ) : (
            <div
              onClick={(event) => {
                if (!(event.target instanceof Element) || !event.target.closest("a[data-airing]"))
                  return;
                event.preventDefault();
                setOpened(true);
              }}
            >
              <Calendar
                openNext
                today="2026-12-15"
                load={() => Promise.resolve([])}
                shows={[
                  series("Departure", { episodes: changed ? [earlier, opening] : [opening] }),
                ]}
              />
            </div>
          )}
        </EntryMemory>
      );
    }
    onTestFinished(mount(<Reader />));
    const link = page.getByRole("link", { name: /Chapter 1/ });
    link.element().focus();
    if (action === "Back") {
      await userEvent.keyboard("{Enter}");
      await expect.element(button("Return")).toBeVisible();
    }
    flushSync(update);
    if (action === "Back") await button("Return").click();
    await new Promise(requestAnimationFrame);
    await expect.element(link, { timeout: 600 }).toHaveFocus();
    await expect
      .element(page.getByRole("button", { name: /Mon Dec 21/ }))
      .toHaveAccessibleDescription("Monday 21 December, 1 episode");
  },
);
