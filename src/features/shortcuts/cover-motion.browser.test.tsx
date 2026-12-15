import "./chapter-motion.css";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { coverMotion } from "./cover-motion";

const path = "/show/50";
let gallery: HTMLElement;
const cover = async (library: boolean, src = "/issue-cat.webp") => {
  const image = new Image(80, 120);
  image.src = src;
  await image.decode();
  const frame = document.createElement("div");
  frame.className = "show-print-poster";
  frame.style.cssText =
    "position:fixed;top:" + (library ? "300px" : "60px") + ";left:10px;width:80px;height:120px";
  frame.append(image);
  const host = document.createElement(library ? "a" : "div");
  if (host instanceof HTMLAnchorElement) host.href = path;
  host.append(frame);
  gallery.className = library ? "library-grid" : "show-cover";
  gallery.dataset.layout = "Posters";
  gallery.replaceChildren(host);
  return frame;
};
const motion = coverMotion();
const effects = () => document.getAnimations().filter((a) => a.id === "cover-transfer");
beforeEach(async () => {
  await page.viewport(390, 844);
  gallery = document.createElement("div");
  document.body.append(gallery);
});
afterEach(() => {
  motion.cancel();
  gallery.remove();
  vi.restoreAllMocks();
});
it.each([true, false])(
  "follows the same decoded poster in both directions, shelf departure %s",
  async (library) => {
    const [from, to] = library ? ["/library", path] : [path, "/library"];
    if (!from || !to) throw Error("Missing path");
    await cover(library);
    motion.start(from, to);
    const target = await cover(!library);
    motion.finish(to);
    await expect.poll(() => effects().length, { timeout: 450 }).toBe(1);
    const effect = effects()[0]?.effect;
    expect(effect instanceof KeyframeEffect && effect.target).toBe(target.querySelector("img"));
    expect(target.contains(document.elementFromPoint(42, library ? 100 : 350))).toBe(true);
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(effects()).toHaveLength(0);
  },
);
it.each([
  "reduced",
  "offscreen",
  "spines",
  "different art",
  "wrong title",
  "interrupted",
  "too late",
])("leaves a simple cut for %s", async (reason) => {
  const source = await cover(true);
  if (reason === "offscreen") source.style.top = "-400px";
  if (reason === "spines") gallery.dataset.layout = "Spines";
  if (reason === "reduced")
    vi.spyOn(window, "matchMedia").mockReturnValue(window.matchMedia("not all"));
  motion.start("/library", reason === "wrong title" ? "/show/51" : path);
  if (reason === "interrupted") motion.cancel();
  if (reason === "too late") vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
  await cover(false, reason === "different art" ? "/issue-panels.webp" : undefined);
  motion.finish(path);
  await new Promise(requestAnimationFrame);
  expect(effects()).toHaveLength(0);
});

it.each(["wheel", "pointerdown", "keydown", "visibilitychange"])(
  "cancels on %s during route loading and before paint",
  async (event) => {
    for (const onLoad of [true, false]) {
      await cover(true);
      motion.start("/library", path);
      if (onLoad) document.dispatchEvent(new Event(event));
      await cover(false);
      motion.finish(path);
      if (!onLoad) document.dispatchEvent(new Event(event));
      await new Promise(requestAnimationFrame);
      expect(effects()).toHaveLength(0);
    }
  },
);

it("a queued finish cannot cancel the next trip", async () => {
  await cover(true);
  motion.start("/library", path);
  await cover(false);
  motion.finish(path);
  await new Promise(requestAnimationFrame);
  const old = effects()[0];
  if (!old) throw Error("Expected an opening animation");
  old.finish();
  motion.start(path, "/library");
  await cover(true);
  motion.finish("/library");
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  expect(effects()).toHaveLength(1);
});
