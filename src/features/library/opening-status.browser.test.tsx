import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { EntryMemory } from "../../ui/entry-memory";
import { series } from "../show/components/catalog-fixture";
import { showFacts } from "../show/components/show-print";
import { Library } from "./Library";
import "../../ui/tokens.css";

function collection(status: "plan" | "watching" | "completed") {
  return [
    series("Rain Station", { tmdbId: 1, status: "caught-up" }),
    series("Night Parcel", { tmdbId: 2, status: "completed" }),
    series("Fox Lantern", { tmdbId: 3, status }),
  ].map((show) => ({ show, facts: showFacts(show, "2026-12-14") }));
}
const mixed = collection("watching");
const planned = collection("plan");
const completed = collection("completed");
const status = page.getByLabelText("Show status");

it.each([
  ["watching", mixed, ["Fox Lantern"]],
  ["all", planned, ["Fox Lantern", "Night Parcel", "Rain Station"]],
] as const)(
  "hydrates the opening shelf with the selected status %s",
  async (filter, shows, expected) => {
    const host = document.createElement("div");
    document.body.append(host);
    onTestFinished(() => {
      host.remove();
    });
    const view = <Library shows={shows} />;
    host.innerHTML = renderToString(view);
    const original = status.element();
    expect(original).toHaveValue(filter);
    const titles = () =>
      Array.from(host.querySelectorAll(".library-grid h3"), (title) => title.textContent);
    expect(titles()).toEqual(expected);
    const root = hydrateRoot(host, view);
    onTestFinished(() => {
      root.unmount();
    });
    await page.getByLabelText("Spines").click();
    await expect.element(page.getByLabelText("Spines")).toHaveAttribute("aria-pressed", "true");
    expect(status.element()).toBe(original);
    expect(titles()).toEqual(expected);
  },
);

it("keeps the first nonempty shelf for this visit, including Back after a status change", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  function visit(entry: string, shows?: typeof mixed) {
    flushSync(() => {
      root.render(<EntryMemory entry={entry}>{shows && <Library shows={shows} />}</EntryMemory>);
    });
  }
  visit("first", planned);
  expect(status.element()).toHaveValue("all");
  visit("first", mixed);
  expect(status.element()).toHaveValue("all");
  visit("show");
  visit("first", mixed);
  expect(status.element()).toHaveValue("all");
  visit("show");
  visit("next", []);
  expect(page.getByText("Your library is empty").element()).toBeVisible();
  visit("next", mixed);
  expect(status.element()).toHaveValue("watching");
  expect(page.getByRole("status").element()).toHaveTextContent("1 / 3");
  visit("next", completed);
  expect(status.element()).toHaveValue("watching");
  visit("show");
  visit("next", completed);
  expect(status.element()).toHaveValue("watching");
  expect(page.getByText("No matching shows").element()).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  expect(status.element()).toHaveValue("all");
  expect(page.getByRole("status").element()).toHaveTextContent("3");
  visit("next", mixed);
  expect(status.element()).toHaveValue("all");
});
