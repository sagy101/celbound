import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mount } from "../../show/components/catalog-fixture";
import { PlaybackStrip } from "./PlaybackStrip";
import "../../../ui/tokens.css";

it.each([
  { position: 582.9, label: "Resume S01E06 at 09:42 / 24:00", text: "09:42 / 24:00" },
  { position: 0, label: "Play S01E06 at 00:00 / 24:00", text: "00:00 / 24:00" },
  { position: 1440, label: "Play S01E06 at 00:00 / 24:00", text: "00:00 / 24:00" },
])("prints $label for the current cut", async ({ position, label, text }) => {
  const open = vi.fn();
  const cleanup = mount(
    <PlaybackStrip code="S01E06" progress={{ position, duration: 1440 }} onOpen={open} />,
  );
  try {
    const button = page.getByRole("button", { name: label, exact: true });
    expect(button.element().textContent).toContain(text);
    expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    button.element().focus();
    await userEvent.keyboard(" ");
    expect(open).toHaveBeenCalledExactlyOnceWith(button.element());
  } finally {
    cleanup();
  }
});

it("replays a watched episode from the start", async () => {
  const open = vi.fn();
  const cleanup = mount(
    <PlaybackStrip
      code="S01E04"
      replay
      progress={{ position: 1290, duration: 1440 }}
      onOpen={open}
    />,
  );
  try {
    const button = page.getByRole("button", {
      name: "Replay S01E04 at 00:00 / 24:00",
      exact: true,
    });
    expect(button.element().textContent).toContain("00:00 / 24:00");
    await button.click();
    expect(open).toHaveBeenCalledExactlyOnceWith(button.element());
  } finally {
    cleanup();
  }
});
