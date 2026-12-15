import { loadLibraryCards } from "../show/commands";
import type { LibraryEntry } from "../show/library-views";

// One shelf in the browser document. Never retain a server-rendered shelf.
let shelf: { revision: string; cards: LibraryEntry[] } | undefined;

export async function readShelf() {
  // A later navigation can replace the shelf while this check is in flight.
  const previous = shelf;
  const latest = await loadLibraryCards({
    headers:
      typeof window === "undefined" ? {} : { "x-celbound-shelf": previous?.revision ?? "initial" },
  });
  // Older servers always send a complete list. Only a confirmed match can reuse it.
  if (Array.isArray(latest)) return latest;
  if (latest === null && previous) return previous.cards;
  if (!latest) throw new Error("Missing library snapshot");
  if (typeof window !== "undefined") shelf = latest;
  return latest.cards;
}
