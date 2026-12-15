export const undoWindowMs = 60000;

export interface UndoOutcome {
  restored: number;
  skipped: number;
}
export function undoNotice({ restored, skipped }: UndoOutcome) {
  if (!restored)
    return { message: skipped ? "Kept newer watch changes." : "This undo is no longer available." };
  if (skipped) return { message: "Restored watch history and kept newer changes." };
  return { message: "Watch history restored", restored: true };
}
