import { useEntryText } from "./entry-memory";
import { useLayoutEffect, useRef } from "react";

export function useSearchInput() {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useEntryText("search", "");
  useLayoutEffect(() => {
    // The server-rendered field may have received text before React attached its listeners.
    if (input.current?.value && input.current.value !== value) setValue(input.current.value);
  }, [setValue, value]);
  return { input, value, setValue };
}
