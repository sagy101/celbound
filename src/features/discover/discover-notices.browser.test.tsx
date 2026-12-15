import { expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Shell } from "../../ui/shell";
import { mount } from "../show/components/catalog-fixture";
import { DiscoverPage } from "./DiscoverPage";
import "../../ui/tokens.css";
import "../show/components/watch-feedback.css";

const title = "The Lighthouse at the End of the Calendar and the Secret City Below the Ocean";
const close = page.getByRole("button", { name: "Dismiss", exact: true });
const add = page.getByRole("button", { name: "Add " + title });
const hide = page.getByRole("button", { name: "Not interested in " + title });

async function issue(width: number, success = false, firstSave?: Promise<never>) {
  await page.viewport(width, width === 360 ? 800 : 360);
  const original = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "200%";
  const picks = ["Night", title, "Rain", "Moonlight"].map((name, id) => ({
    id: id + 1,
    tmdbId: id + 10,
    title: name,
    poster: null,
    banner: null,
    trailer: null,
    genres: ["Adventure"],
    services: [],
    premiere: "28 Oct 2026",
    score: 87,
    why: "",
    wildcard: false,
    inLibrary: false,
  }));
  const fail = () => Promise.reject(new TypeError("Failed to fetch"));
  const cleanup = mount(
    <Shell path="/discover" date="2026-12-15">
      <DiscoverPage
        data={{ season: "Fall", nextSeason: "Winter", picks, sequels: [], upcoming: [] }}
        add={(id) => (id === 11 && firstSave ? firstSave : fail())}
        dismiss={success ? () => Promise.resolve() : fail}
      />
    </Shell>,
  );
  onTestFinished(() => {
    cleanup();
    document.documentElement.style.fontSize = original;
    window.scrollTo(0, 0);
  });
  await document.fonts.ready;
}

function exposed(element: Element) {
  const box = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
}

it.each([360, 800])(
  "keeps both ends of a long error and Dismiss reachable at %i",
  async (width) => {
    await issue(width);
    await add.click();
    const alert = page.getByRole("alert");
    await expect
      .element(alert, { timeout: 750 })
      .toHaveTextContent("Could not add " + title + ". Check your connection and try again.");
    const words = alert.element();
    const text = document.createRange();
    text.selectNodeContents(words);
    const lines = () => Array.from(text.getClientRects());
    const notice = words.closest(".discover-notice");
    if (!notice) throw Error("Missing notice");
    const within = (line: DOMRect | undefined) => {
      const box = notice.getBoundingClientRect();
      return !!line && line.top >= box.top && line.bottom <= box.bottom;
    };
    expect(within(lines()[0])).toBe(true);
    expect(exposed(close.element())).toBe(true);
    close.element().focus();
    await userEvent.tab({ shift: true });
    expect(document.activeElement?.contains(words)).toBe(true);
    await userEvent.keyboard("{End}");
    await expect.poll(() => within(lines().at(-1)), { timeout: 800 }).toBe(true);
    expect(exposed(close.element())).toBe(true);
    await userEvent.tab();
    await expect.element(close).toHaveFocus();
  },
);

it.each(["add", "hide", "hidden"])(
  "returns keyboard Dismiss to the affected pick after %s",
  async (outcome) => {
    await issue(360, outcome === "hidden");
    const button = outcome === "add" ? add : hide;
    button.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(close).toBeVisible();
    close.element().focus();
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await userEvent.keyboard("{Enter}");
    const target = outcome === "hidden" ? page.getByRole("button", { name: "Add Rain" }) : button;
    await expect.element(target, { timeout: 600 }).toHaveFocus();
    expect(exposed(target.element())).toBe(true);
  },
);

it("does not scroll a reader back to an earlier error on pointer Dismiss", async () => {
  await issue(360);
  await add.click();
  await expect.element(close).toBeVisible();
  const current = page.getByRole("button", { name: "Add Moonlight" }).element();
  current.scrollIntoView({ block: "center", behavior: "instant" });
  const y = current.getBoundingClientRect().top;
  await close.click();
  expect(current.getBoundingClientRect().top).toBe(y);
  await expect.element(add).not.toHaveFocus();
});

it("returns to the last command when an earlier error arrives last", async () => {
  let reject!: (reason: Error) => void;
  const first = new Promise<never>((_, fail) => {
    reject = fail;
  });
  await issue(360, false, first);
  add.element().focus();
  await userEvent.keyboard("{Enter}");
  const rain = page.getByRole("button", { name: "Add Rain" });
  rain.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("alert"), { timeout: 750 })
    .toHaveTextContent("Could not add Rain. Check your connection and try again.");
  reject(new TypeError("Failed to fetch"));
  await expect.element(close).toBeVisible();
  close.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(rain, { timeout: 600 }).toHaveFocus();
  expect(exposed(rain.element())).toBe(true);
});
