import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { useState } from "react";
import { mount } from "../show/components/catalog-fixture";
import { AddFeedback, useAddFeedback } from "./add-feedback";
import "../../ui/tokens.css";

function Trial() {
  const [entry, setEntry] = useState("search");
  return (
    <AddFeedback entry={entry}>
      {entry === "search" ? (
        <Search
          open={() => {
            setEntry("series");
          }}
        />
      ) : (
        <button
          onClick={() => {
            setEntry("search");
          }}
        >
          Back
        </button>
      )}
      <button
        onClick={() => {
          setEntry("series");
        }}
      >
        Forward
      </button>
    </AddFeedback>
  );
}

function Search({ open }: { open: () => void }) {
  const notify = useAddFeedback();
  function save(inserted: boolean) {
    open();
    notify({ name: "Blue Period", entry: "series", inserted });
  }
  return (
    <>
      <button
        onClick={() => {
          save(true);
        }}
      >
        Add
      </button>
      <button
        onClick={() => {
          save(false);
        }}
      >
        Duplicate
      </button>
    </>
  );
}

let cleanup: () => void;
afterEach(() => {
  cleanup();
});
it("keeps the saved title across navigation without replaying on Back or Forward", async () => {
  cleanup = mount(<Trial />);
  expect(document.querySelector(".shelf-mark")).toBeNull();
  await page.getByRole("button", { name: "Add" }).click();
  const status = page.getByRole("status");
  await expect.element(status).toHaveTextContent("Blue Period added to your library");
  expect(status.element().querySelector(".shelf-mark")).not.toBeNull();
  const receipt = status.element().getBoundingClientRect();
  expect(receipt.bottom).toBeLessThanOrEqual(
    page.getByRole("button", { name: "Back" }).element().getBoundingClientRect().top,
  );
  await page.getByRole("button", { name: "Back" }).click();
  expect(status.all()).toHaveLength(0);
  await page.getByRole("button", { name: "Forward" }).click();
  expect(status.all()).toHaveLength(0);
});
it("explains a concurrent addition without claiming the watch range changed", async () => {
  cleanup = mount(<Trial />);
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Blue Period is already in your library. Progress unchanged.");
  expect(document.querySelector(".shelf-mark")).toBeNull();
});
