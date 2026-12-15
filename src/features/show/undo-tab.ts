import { createMiddleware } from "@tanstack/react-start";
import { z } from "zod";

// One random label for the life of this document. Never persist it in browser storage.
let tab: string | undefined;
const header = "x-celbound-undo-tab";
export function undoHeaders() {
  tab ??= crypto.randomUUID();
  return { [header]: tab };
}

const label = z.uuidv4().nullable();
export const undoTab = createMiddleware().server(({ next, request }) =>
  next({ context: { undoTab: label.parse(request.headers.get(header)) } }),
);
