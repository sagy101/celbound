import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { PlaybackChoices } from "./PlaybackChoices";
import "../../ui/tokens.css";

it("scopes compact choices to one episode and edits a single language at a time", async () => {
  const onChange = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(
      <PlaybackChoices
        compact
        scope="for episode 6"
        value={{ audio: "he", subtitles: "off" }}
        onChange={onChange}
      />,
    );
    const audio = page.getByRole("combobox", { name: "Audio for episode 6" });
    const subtitles = page.getByRole("combobox", { name: "Subtitles for episode 6" });
    await expect.element(audio).toHaveValue("he");
    await expect.element(subtitles).toHaveValue("off");
    for (const field of [audio, subtitles]) {
      expect(field.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    await audio.selectOptions("original");
    expect(onChange).toHaveBeenLastCalledWith({ audio: "original", subtitles: "off" });
    await subtitles.selectOptions("ja");
    expect(onChange).toHaveBeenLastCalledWith({ audio: "he", subtitles: "ja" });
  } finally {
    root.unmount();
    host.remove();
  }
});

it("only offers tracks available to the player and labels the file audio honestly", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(
      <PlaybackChoices
        compact
        options={{
          audio: [{ value: "original" }],
          subtitles: [{ value: "off" }, { value: "ko", label: "Korean" }],
        }}
        value={{ audio: "original", subtitles: "off" }}
        onChange={vi.fn()}
      />,
    );
    await expect.element(page.getByRole("option", { name: "File audio" })).toBeInTheDocument();
    expect(
      page
        .getByRole("option")
        .elements()
        .map((option) => option.textContent),
    ).toEqual(["File audio", "Off", "Korean"]);
  } finally {
    root.unmount();
    host.remove();
  }
});
