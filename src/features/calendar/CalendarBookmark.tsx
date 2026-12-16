import { useEffect, useState, type RefObject } from "react";
import { canAnimate } from "../../ui/effects/motion-policy";
import { Icon } from "../../ui/primitives/icon";

export function CalendarBookmark({ page }: { page: RefObject<HTMLDivElement | null> }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const dates = page.current?.querySelector(".calendar-fold");
    if (!dates) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setVisible(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
        }
      },
      // End can jump straight from above the date strip to below it on short screens.
      {
        root: document,
        rootMargin: `0px 0px ${String(document.documentElement.scrollHeight)}px 0px`,
      },
    );
    observer.observe(dates);
    return () => {
      observer.disconnect();
    };
  }, [page]);

  return (
    <button
      type="button"
      className="calendar-bookmark"
      aria-hidden={!visible}
      disabled={!visible}
      aria-label="Back to calendar controls"
      onClick={() => {
        const controls = page.current;
        controls
          ?.querySelector<HTMLButtonElement>(".calendar-views [aria-pressed=true]")
          ?.focus({ preventScroll: true });
        if (!controls) return;
        const notice = controls.querySelector(".calendar-checking");
        const inset = notice?.getBoundingClientRect().bottom ?? 0;
        window.scrollBy({
          top: controls.getBoundingClientRect().top - inset - 16,
          behavior: canAnimate() ? "smooth" : "instant",
        });
      }}
    >
      <Icon name="next" />
    </button>
  );
}
