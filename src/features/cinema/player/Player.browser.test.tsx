import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import type { PlaybackSample } from "../../../lib/cinema";
import { mount } from "../../show/components/catalog-fixture";
import "../../../ui/tokens.css";
import type { TrackEvidence } from "../track-evidence";
import { Player } from "./Player";
import fixture from "./fixture.webm?url";

// Original fixture. Encode four 64×36 JPEGs (blue, red, green, orange) with
// Playwright's bundled ffmpeg -f image2pipe -framerate 1 -c:v mjpeg -i pipe:0
// -g 1 -c:v libvpx-vp9 -f webm fixture.webm
const title = "Sky Courier · S01E06";
const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = page.getByRole("dialog", { name: title });
let cleanup: () => void;
afterEach(() => {
  cleanup();
});
function render(url = fixture, initialDuration = 4, host: HTMLElement = document.body) {
  const trigger = document.createElement("button");
  host.append(trigger);
  trigger.focus();
  const samples: PlaybackSample[] = [];
  const onTracks = vi.fn();
  const onEvidence = vi.fn<(evidence: TrackEvidence) => void>();
  const onFailure = vi.fn();
  const close = vi.fn(() => {
    unmount();
  });
  const unmount = mount(
    <Player
      url={url}
      trigger={trigger}
      title={title}
      preferences={{ audio: "ja", subtitles: "en" }}
      initialTime={1}
      initialDuration={initialDuration}
      onTracks={onTracks}
      onEvidence={onEvidence}
      onSample={(s) => {
        samples.push(s);
      }}
      onClose={close}
      onFailure={onFailure}
    />,
  );
  cleanup = () => {
    if (trigger.isConnected) {
      if (!close.mock.calls.length) unmount();
      trigger.remove();
    }
  };
  const video = document.querySelector("video");
  if (!video) throw Error("Missing video");
  return { trigger, samples, video, close, onTracks, onEvidence, onFailure };
}

it("asks before unavailable language substitution, binds real captions and stops on Escape", async () => {
  await page.viewport(360, 800);
  const { trigger, samples, video, onTracks, close } = render();
  await expect.element(dialog).toBeVisible();
  await expect.element(button("Close")).toHaveFocus();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent(
      "Your browser can’t confirm your preferred tracks. Check audio and subtitles before playing.",
    );
  expect(video.paused).toBe(true);
  expect(samples).toEqual([]);
  expect(dialog.element().querySelector("a,iframe,object,embed")).toBeNull();
  expect(video.controls).toBe(false);
  expect(video.crossOrigin).toBe("anonymous");
  expect(video.disableRemotePlayback).toBe(true);
  const captions = video.addTextTrack("captions", "English", "en-US");
  const chapters = video.addTextTrack("chapters", "Not subtitles", "ja");
  const hebrew = video.addTextTrack("subtitles", "Hebrew", "he");
  const select = page.getByRole("combobox", { name: /Subtitles/ });
  await expect.element(select).toHaveValue("en");
  await select.selectOptions("off");
  await select.selectOptions("he");
  expect(hebrew.mode).toBe("showing");
  expect(captions.mode).toBe("disabled");
  expect(chapters.mode).not.toBe("showing");
  expect(samples).toEqual([]);
  expect(onTracks).not.toHaveBeenCalled();
  await button("Play").click();
  await expect.poll(() => samples[0]?.event).toBe("start");
  expect(samples.map((s) => s.event)).toEqual(["start", "tracks"]);
  expect(onTracks).toHaveBeenCalledExactlyOnceWith({ audio: "original", subtitles: "he" });
  expect(samples[0]?.position).toBeGreaterThanOrEqual(1);
  await button("Mute").click();
  expect(video.muted).toBe(true);
  await button("Pause").click();
  await expect.poll(() => samples.at(-1)?.event).toBe("pause");
  await select.selectOptions("off");
  expect(hebrew.mode).toBe("disabled");
  expect(samples.at(-1)?.event).toBe("tracks");
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(document.activeElement).toBe(trigger);
  expect(video.paused).toBe(true);
  expect(video.hasAttribute("src")).toBe(false);
  expect(samples.at(-1)?.event).toBe("stop");
  expect(close).toHaveBeenCalledTimes(1);
});

it("resumes and seeks without treating skipped seconds as watched", async () => {
  const { samples, video } = render();
  await button("Play").click();
  await expect.poll(() => video.currentTime).toBeGreaterThan(1.1);
  await expect.poll(() => samples[0]?.event).toBe("start");
  await button("Pause").click();
  await expect.poll(() => samples.at(-1)?.event).toBe("pause");
  const paused = video.currentTime;
  expect(samples.at(-1)?.intervals).toEqual([[1, paused]]);
  const seek = page.getByRole("slider", { name: /Seek/ });
  seek.element().focus();
  await userEvent.keyboard("{End}");
  await expect.poll(() => samples.at(-1)?.event).toBe("seek");
  const sought = samples.at(-1);
  expect(sought?.position).toBeGreaterThan(3.9);
  expect(sought?.position).toBeGreaterThan(paused + 1);
  expect(sought?.intervals).toEqual([[1, paused]]);
  await button("Close").click();
  await expect.element(dialog).not.toBeInTheDocument();
});

it("samples lifecycle and end without advancing to another source", async () => {
  const { samples, video } = render();
  await button("Play").click();
  await expect.poll(() => samples.length).toBeGreaterThan(0);
  window.dispatchEvent(new Event("pagehide"));
  await expect.poll(() => video.paused).toBe(true);
  await button("Play").click();
  await expect.poll(() => samples.some((s) => s.event === "resume")).toBe(true);
  video.currentTime = 3.75;
  await expect.poll(() => samples.at(-1)?.event).toBe("end");
  expect(video.paused).toBe(true);
  const count = samples.length;
  window.dispatchEvent(new PopStateEvent("popstate"));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(samples).toHaveLength(count);
});

it.each([
  [fixture, 5],
  ["data:text/html,<script>alert(1)</script>", 4],
] as const)("refuses a different runtime or non-media resource", async (url, duration) => {
  const { samples, onFailure } = render(url, duration);
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(button("Play").all()).toHaveLength(0);
  await button("Where to watch").click();
  await expect.poll(() => onFailure.mock.calls.length).toBe(1);
  expect(samples).toEqual([]);
});

it("saves nothing when the media clock advances but presentation fails before a frame", async () => {
  const held = vi.spyOn(HTMLVideoElement.prototype, "requestVideoFrameCallback").mockReturnValue(1);
  try {
    const { video, samples } = render();
    await button("Play").click();
    await expect.element(button("Pause")).toBeVisible();
    await expect.poll(() => video.played.length).toBeGreaterThan(0);
    video.dispatchEvent(new Event("error"));
    await expect.element(page.getByRole("alert")).toBeVisible();
    await button("Close").click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(samples).toEqual([]);
  } finally {
    held.mockRestore();
  }
});

it("keeps an exit and the episode in fullscreen, including at double text", async () => {
  await page.viewport(1280, 800);
  const { video } = render();
  await button("Fullscreen").click();
  await expect.element(button("Exit fullscreen")).toBeVisible();
  expect(document.fullscreenElement?.contains(video)).toBe(true);
  await button("Exit fullscreen").click();
  await expect.poll(() => document.fullscreenElement).toBe(null);
  document.documentElement.style.fontSize = "200%";
  try {
    for (const width of [1280, 360]) {
      await page.viewport(width, 800);
      const el = dialog.element();
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
      for (const target of el.querySelectorAll("button,select,input")) {
        expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    }
  } finally {
    document.documentElement.style.removeProperty("font-size");
  }
});

it("reports only exposed languages, independently of player edits and fallback choices", async () => {
  const { video, samples, onEvidence, onTracks } = render();
  await expect.element(button("Play")).toBeVisible();
  expect(onEvidence).toHaveBeenCalledExactlyOnceWith({ audio: [], subtitles: [] });
  video.addTextTrack("captions", "English", "eng");
  video.addTextTrack("subtitles", "English alternate", "en-US");
  video.addTextTrack("chapters", "Japanese chapters", "ja");
  video.addTextTrack("captions", "Untagged", "und");
  video.addTextTrack("subtitles", "Hebrew", "heb");
  await expect.poll(() => onEvidence.mock.calls.length).toBe(6);
  expect(onEvidence).toHaveBeenLastCalledWith({ audio: [], subtitles: ["en", "he"] });
  await page.getByRole("combobox", { name: /Subtitles/ }).selectOptions("off");
  expect(onEvidence).toHaveBeenCalledTimes(6);
  expect(samples).toEqual([]);
  expect(onTracks).not.toHaveBeenCalled();
});

it("uses the latest evidence callback without reopening the media", async () => {
  const trigger = document.createElement("button");
  const later = vi.fn<(evidence: TrackEvidence) => void>();
  function Watch() {
    const [bound, setBound] = useState(false);
    return (
      <Player
        url={fixture}
        trigger={trigger}
        title={title}
        initialTime={1}
        preferences={{ audio: "ja", subtitles: "en" }}
        onClose={() => undefined}
        onSample={() => undefined}
        onTracks={() => undefined}
        onEvidence={
          bound
            ? later
            : () => {
                setBound(true);
              }
        }
      />
    );
  }
  cleanup = mount(<Watch />);
  await expect.element(button("Play")).toBeVisible();
  const video = document.querySelector("video");
  if (!video) throw Error("Missing video");
  video.addTextTrack("subtitles", "English", "en");
  await expect.poll(() => later.mock.calls.length).toBe(1);
  expect(later).toHaveBeenCalledExactlyOnceWith({ audio: [], subtitles: ["en"] });
});

it("marks only the last copy of a language removed during playback as lost", async () => {
  const { video, onEvidence } = render();
  const audio = Object.assign(new EventTarget(), {
    length: 3,
    0: { language: "jpn", enabled: true },
    1: { language: "ja-JP", enabled: false },
    2: { language: "eng", enabled: false },
  });
  Object.defineProperty(video, "audioTracks", { value: audio });
  await expect.element(button("Play")).toBeVisible();
  expect(onEvidence).toHaveBeenCalledExactlyOnceWith({ audio: ["ja", "en"], subtitles: [] });
  audio.length = 2;
  audio.dispatchEvent(new Event("removetrack"));
  expect(onEvidence).toHaveBeenLastCalledWith({ audio: ["ja"], subtitles: [] });
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  audio.length = 1;
  audio.dispatchEvent(new Event("removetrack"));
  expect(onEvidence).toHaveBeenLastCalledWith({ audio: ["ja"], subtitles: [] });
  expect(video.paused).toBe(false);
  audio.length = 0;
  audio.dispatchEvent(new Event("removetrack"));
  expect(onEvidence).toHaveBeenLastCalledWith({
    audio: [],
    subtitles: [],
    lost: { audio: ["ja"] },
  });
  expect(video.paused).toBe(true);
  audio.length = 1;
  audio.dispatchEvent(new Event("addtrack"));
  expect(onEvidence).toHaveBeenLastCalledWith({ audio: ["ja"], subtitles: [] });
});

function captionTrack(language: string) {
  const track = document.createElement("track");
  track.kind = "captions";
  track.srclang = language;
  track.src = "data:text/vtt,WEBVTT%0A%0A00%3A00.000%20--%3E%2000%3A03.000%0AHello%0A";
  return track;
}

it("keeps both losses if audio and subtitles disappear before the browser reports either", async () => {
  const { video, onEvidence } = render();
  const audio = Object.assign(new EventTarget(), {
    length: 1,
    0: { language: "ja", enabled: true },
  });
  Object.defineProperty(video, "audioTracks", { value: audio });
  await expect.element(button("Play")).toBeVisible();
  const caption = captionTrack("en");
  video.append(caption);
  await expect.poll(() => caption.track.mode).toBe("showing");
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  caption.remove();
  audio.length = 0;
  audio.dispatchEvent(new Event("removetrack"));
  expect(video.paused).toBe(true);
  expect(onEvidence).toHaveBeenLastCalledWith({
    audio: [],
    subtitles: [],
    lost: { audio: ["ja"], subtitles: ["en"] },
  });
});

it("does not silently continue when the selected caption track disappears", async () => {
  const { video, onEvidence } = render();
  await expect.element(button("Play")).toBeVisible();
  const track = captionTrack("en");
  const hebrew = captionTrack("he");
  video.append(hebrew, track);
  await expect.poll(() => track.track.mode).toBe("showing");
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  hebrew.remove();
  track.remove();
  await expect.poll(() => video.paused, { timeout: 1200 }).toBe(true);
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("A language became unavailable. Check your choices before playing.");
  expect(onEvidence).toHaveBeenLastCalledWith({
    audio: [],
    subtitles: [],
    lost: { subtitles: ["he", "en"] },
  });
  video.addTextTrack("captions", "Hebrew", "he");
  await expect
    .poll(() => onEvidence.mock.lastCall?.[0])
    .toEqual({
      audio: [],
      subtitles: ["he"],
      lost: { subtitles: ["en"] },
    });
  video.addTextTrack("captions", "English", "en-US");
  await expect
    .poll(() => onEvidence.mock.lastCall?.[0])
    .toEqual({ audio: [], subtitles: ["he", "en"] });
  expect(video.paused).toBe(true);
});

it("reveals temporary buffering and tears down pending media on unmount", async () => {
  const { video, samples } = render();
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  // The pause control can appear before the first frame earns playback credit.
  await expect.poll(() => samples[0]?.event).toBe("start");
  video.dispatchEvent(new Event("waiting"));
  await expect.element(page.getByRole("status")).toHaveTextContent("Buffering…");
  expect(samples.at(-1)?.event).toBe("stall");
  cleanup();
  const count = samples.length;
  expect(samples.at(-1)?.event).toBe("stop");
  video.dispatchEvent(new Event("playing"));
  window.dispatchEvent(new Event("pagehide"));
  expect(samples).toHaveLength(count);
  expect(video.hasAttribute("src")).toBe(false);
});

it("respects reduced motion and releases the dialog without starting playback", async () => {
  const browser = cdp();
  await browser.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const { trigger, samples } = render();
    expect(dialog.element().getAnimations()).toHaveLength(0);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    expect(samples).toEqual([]);
  } finally {
    await browser.send("Emulation.setEmulatedMedia", { features: [] });
  }
});

it("returns to the parent dialog if its play control vanished during playback", async () => {
  const sheet = document.createElement("dialog");
  const close = document.createElement("button");
  close.setAttribute("aria-label", "Close");
  sheet.append(close);
  document.body.append(sheet);
  sheet.showModal();
  try {
    const { trigger } = render(fixture, 4, sheet);
    trigger.remove();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(document.activeElement).toBe(close);
  } finally {
    sheet.remove();
  }
});

it("discards a pre-play choice if the reader closes without playing", async () => {
  const { video, samples, onTracks } = render();
  await expect.element(button("Play")).toBeVisible();
  video.addTextTrack("subtitles", "English", "en");
  const select = page.getByRole("combobox", { name: /Subtitles/ });
  await expect.element(select).toHaveValue("en");
  await select.selectOptions("off");
  await button("Close").click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(samples).toEqual([]);
  expect(onTracks).not.toHaveBeenCalled();
});

it("retires an ended session before late playback events or another Play", async () => {
  const { video, samples, trigger } = render();
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  await expect.poll(() => samples[0]?.event).toBe("start");
  video.currentTime = 3.8;
  await expect.poll(() => samples.at(-1)?.event).toBe("end");
  const count = samples.length;
  window.dispatchEvent(new Event("pagehide"));
  video.dispatchEvent(new Event("playing"));
  video.dispatchEvent(new Event("seeked"));
  expect(samples).toHaveLength(count);
  expect(button("Play").all()).toHaveLength(0);
  expect(page.getByRole("slider").all()).toHaveLength(0);
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Playback ended. Close and open this episode again to replay.");
  await button("Close").click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(document.activeElement).toBe(trigger);
  expect(samples).toHaveLength(count);
});

it("keeps the pause button clear of the picture and lets a tap anywhere on the film pause it", async () => {
  await page.viewport(360, 800);
  const { video } = render();
  await button("Play").click();
  await expect.element(button("Pause")).toBeVisible();
  const picture = video.getBoundingClientRect();
  const toggle = button("Pause").element();
  const box = toggle.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(picture.bottom - 1);
  expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
  const target = document.elementFromPoint(picture.x + 20, picture.y + 20);
  expect(target?.closest("button")).toBe(toggle);
  if (!(target instanceof HTMLElement)) throw Error("Missing player hit area");
  target.click();
  await expect.poll(() => video.paused).toBe(true);
  await expect.element(button("Play")).toBeVisible();
});

it("folds the language prompt away as playback starts without dropping the picture in one frame", async () => {
  render();
  const status = page.getByRole("status");
  await expect.element(button("Play")).toBeVisible();
  const notice = status.element();
  const folded = vi.fn();
  notice.addEventListener("transitionrun", folded);
  await button("Play").click();
  await expect.poll(() => folded.mock.calls.length, { timeout: 1000 }).toBeGreaterThan(0);
  await expect.poll(() => notice.getBoundingClientRect().height).toBe(0);
});
