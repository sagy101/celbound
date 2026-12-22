import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { useSeasonShelf } from "./use-season-shelf";
import type { DiscoverCard } from "./types";
import type { Theme } from "./themes";

function item(id: number, themes: Theme[] = ["Mystery"]): DiscoverCard {
  return {
    id,
    tmdbId: id,
    title: "Print " + String(id),
    genres: [],
    services: [],
    poster: null,
    banner: null,
    trailer: null,
    score: null,
    why: "",
    wildcard: false,
    premiere: null,
    inLibrary: false,
    themes,
  };
}

interface Props {
  regular: DiscoverCard[];
  additional?: DiscoverCard[];
  archive?: DiscoverCard[];
  hidden?: number[];
  story?: number | undefined;
}

const titles = (items: DiscoverCard[] = []) => items.map((c) => c.title).join(", ");
function TestShelf({ regular, additional, archive, hidden, story }: Props) {
  const shelf = useSeasonShelf(regular, new Set(hidden), story ?? null, additional, archive);
  return (
    <>
      {shelf.choices.map((t) => (
        <button
          key={t}
          onClick={() => {
            shelf.select(t);
          }}
        >
          {t}
        </button>
      ))}
      <h2>{shelf.theme}</h2>
      <p>Current: {titles(shelf.picks)}</p>
      <p>Earlier: {titles(shelf.earlier)}</p>
    </>
  );
}

function shelf(props: Props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  const render = (next: Partial<Props>) => {
    flushSync(() => {
      root.render(<TestShelf {...props} {...next} />);
    });
  };
  render({});
  return render;
}

const select = (name: string) => page.getByRole("button", { name, exact: true }).click();
const row = (text: string) => page.getByText(text, { exact: true });

it("keeps For You unchanged and prioritizes seasonal picks, then tops up with distinct older matches", async () => {
  const update = shelf({
    regular: [item(1), item(2, ["Fantasy"])],
    additional: [item(3, ["Mystery", "Fantasy"])],
    archive: [
      item(4, ["Fantasy"]),
      { ...item(5), categoryEligible: false },
      { ...item(6), tmdbId: 1 },
      { ...item(7), inLibrary: true },
      item(8),
      { ...item(9), tmdbId: 8 },
      item(10),
      item(11),
    ],
  });
  await expect.element(row("Current: Print 1, Print 2")).toBeVisible();
  await expect.element(row("Earlier:")).toBeVisible();
  await select("Mystery");
  await expect.element(row("Current: Print 1, Print 3")).toBeVisible();
  await expect.element(row("Earlier:")).toBeVisible();
  await select("Fantasy");
  await expect.element(row("Current: Print 2, Print 3")).toBeVisible();
  await select("Mystery");
  update({ hidden: [3] });
  await expect.element(row("Earlier: Print 8")).toBeVisible();
  update({ hidden: [1, 3], story: 8 });
  await expect.element(row("Earlier: Print 8, Print 10")).toBeVisible();
  update({ hidden: [1, 3, 8, 9, 10, 11], story: 8 });
  await expect.element(page.getByRole("heading", { name: "Mystery" })).toBeVisible();
  await expect.element(row("Earlier:")).toBeVisible();
});

it("opens a linked category-only title in its category and preserves the bookmark on close", async () => {
  const update = shelf({ regular: [item(1, ["Drama"])], additional: [item(2)], story: 2 });
  await expect.element(page.getByRole("heading", { name: "Mystery" })).toBeVisible();
  update({ story: undefined });
  await expect.element(row("Current: Print 2")).toBeVisible();
  await select("For You");
  await expect.element(row("Current: Print 1")).toBeVisible();
});
