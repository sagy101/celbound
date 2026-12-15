import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { observe } from "../features/discover/measurement/observe";
import { pullPage, releasePage } from "../features/shortcuts/chapter-motion";
import { mount } from "../features/show/components/catalog-fixture";
import { Shell } from "../ui/shell";
import "../ui/tokens.css";

it.each([-280, 280])(
  "restarts the visible second after a chapter pull of %i px retracts",
  async (distance) => {
    await page.viewport(360, 800);
    const cleanup = mount(
      <Shell path="/discover" date="2026-12-14">
        <article style={{ position: "absolute", top: 480, left: 20, width: 320, height: 400 }}>
          Next pick
        </article>
      </Shell>,
    );
    const card = page.getByRole("article").element();
    if (!(card instanceof HTMLElement)) throw Error("Missing card");
    const seen = vi.fn();
    const frame = () => new Promise(requestAnimationFrame);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stop = observe(card, seen);
    try {
      await frame();
      await frame();
      vi.advanceTimersByTime(500);
      const index = distance < 0 ? 3 : 1;
      const tab = document.querySelectorAll(".mast nav a")[index];
      if (!tab) throw Error("Missing adjacent chapter");
      pullPage(distance, index);
      await frame();
      // The tab bar and folded page together obscure over half the card.
      // Its centre is still hittable through the pointer-transparent fold.
      expect(parseFloat(getComputedStyle(tab, "::after").width)).toBe(140);
      expect(document.elementFromPoint(180, 600)).toBe(card);
      vi.advanceTimersByTime(1100);
      expect(seen).not.toHaveBeenCalled();
      releasePage();
      if (distance < 0) {
        // Grab the same leaf again before its return can finish. Its old
        // completion must not clear the second fold or restart observation.
        pullPage(distance, index);
        await frame();
        expect(parseFloat(getComputedStyle(tab, "::after").width)).toBe(140);
        vi.advanceTimersByTime(1100);
        expect(seen).not.toHaveBeenCalled();
        releasePage();
      }
      const closing = tab.getAnimations({ subtree: true });
      expect(closing.length).toBeGreaterThan(0);
      for (const motion of closing) motion.pause();
      await frame();
      vi.advanceTimersByTime(100);
      for (const motion of closing) if (motion.playState === "paused") motion.finish();
      await frame();
      vi.advanceTimersByTime(999);
      expect(seen).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(seen.mock.calls).toEqual([["dwell"]]);
    } finally {
      stop();
      releasePage();
      vi.useRealTimers();
      cleanup();
    }
  },
);
