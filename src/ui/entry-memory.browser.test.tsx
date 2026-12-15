import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished } from "vitest";
import { EntryMemory, useEntryText } from "./entry-memory";

function Chapter({ title }: { title: string }) {
  const [query, search] = useEntryText("search", "");
  const [layout, display] = useEntryText("layout", "Posters");
  return (
    <>
      <button
        onClick={() => {
          search(title);
        }}
      >
        {query}
      </button>
      <button
        onClick={() => {
          display("Spines");
        }}
      >
        {layout}
      </button>
    </>
  );
}

function session() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  return (entry: number, instance = entry) => {
    flushSync(() => {
      root.render(
        <EntryMemory entry={String(entry)}>
          <Chapter key={instance} title={"Train " + String(instance)} />
        </EntryMemory>,
      );
    });
    const [query, layout] = host.querySelectorAll("button");
    if (!query || !layout) throw Error("Chapter missing");
    return {
      read: () => [query.textContent, layout.textContent],
      search: () => {
        flushSync(() => {
          query.click();
        });
      },
      switch: () => {
        flushSync(() => {
          layout.click();
        });
      },
    };
  };
}

it("keeps each of the last 32 edited history entries together, including after another edit", () => {
  const visit = session();
  for (let i = 0; i < 32; i++) {
    const chapter = visit(i);
    chapter.search();
    chapter.switch();
  }
  expect(visit(0).read()).toEqual(["Train 0", "Spines"]);
  visit(0).search();
  visit(32).search();
  expect(visit(1).read()).toEqual(["", "Posters"]);
  expect(visit(0).read()).toEqual(["Train 0", "Spines"]);
  expect(visit(32).read()).toEqual(["Train 32", "Posters"]);
});

it("keeps typing on the departing chapter while its destination loads", () => {
  const visit = session();
  visit(1).switch();
  visit(2, 1).search();
  expect(visit(2).read()).toEqual(["", "Posters"]);
  expect(visit(1).read()).toEqual(["Train 1", "Spines"]);
});
