import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

export function jumpsAcrossShelf(event: KeyboardEvent) {
  const find = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f";
  return event.key === "End" || event.key === "F3" || find;
}

// A fresh visit can show several screens of covers while React finishes the rest.
// End and browser Find need the whole document before their native action runs.
export function useOpeningShelf(opening: boolean, length: number) {
  const [urgent, setUrgent] = useState(false);
  const batch = 36;
  const partial = opening && !urgent && length > batch * 2;
  useLayoutEffect(() => {
    if (!partial) return;
    function reveal(event: KeyboardEvent) {
      if (jumpsAcrossShelf(event))
        flushSync(() => {
          setUrgent(true);
        });
    }
    document.addEventListener("keydown", reveal);
    return () => {
      document.removeEventListener("keydown", reveal);
    };
  }, [partial]);
  return partial ? batch : length;
}
