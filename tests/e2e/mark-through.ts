import { expect, type Page } from "@playwright/test";

export async function markThroughSecondEpisode(page: Page, input: "keyboard" | "click" | "tap") {
  const trigger = page.getByRole("button", { name: "Mark through… · Season 1", exact: true });
  const picker = page.getByRole("dialog", { name: "Mark through · Season 1", exact: true });
  const last = picker.getByRole("combobox", { name: "Last episode", exact: true });
  const submit = picker.getByRole("button", { name: "Mark through S01E02", exact: true });
  if (input === "keyboard") {
    await trigger.press("Enter");
    await expect(last).toBeFocused();
    await expect(last).toHaveValue("");
    await last.press("ArrowDown");
    await last.press("ArrowDown");
    await submit.press("Enter");
  } else {
    await trigger[input]();
    await last.selectOption("S01E02");
    await submit[input]();
  }
  return trigger;
}
