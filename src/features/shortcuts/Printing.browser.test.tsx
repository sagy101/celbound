import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { mount } from "../show/components/catalog-fixture";
import { Printing } from "./Printing";
import { ServiceMark } from "./ServiceMark";
import "../../ui/tokens.css";
it.each([
  ["setup", "Reading the site"],
  ["assist", "Comparing search forms"],
  ["series", "Finding the series"],
  ["episode", "Finding the episode"],
] as const)("announces and cancels %s without waiting for animation", async (task, label) => {
  const cancel = vi.fn();
  const cleanup = mount(
    <>
      <ServiceMark service={{ name: "Winter" }} />
      <Printing task={task} onCancel={cancel} />
    </>,
  );
  try {
    expect(page.getByRole("status").element()).toHaveTextContent(label + "…");
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    cleanup();
  }
});
