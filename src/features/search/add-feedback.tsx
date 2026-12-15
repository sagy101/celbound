import { createContext, useContext, useState, type ReactNode } from "react";
import { ShelfConfirmation } from "../../ui/primitives/shelf-mark";
import "./add-feedback.css";

interface Receipt {
  entry: string;
  name: string;
  inserted: boolean;
}

const Added = createContext<((receipt: Receipt) => void) | null>(null);

export function useAddFeedback() {
  const notify = useContext(Added);
  if (!notify) throw Error("Search needs the Add feedback provider.");
  return notify;
}

// Scope a confirmed Add to its destination. Never write the receipt into history or storage.
export function AddFeedback({ entry, children }: { entry: string; children: ReactNode }) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  if (receipt && receipt.entry !== entry) setReceipt(null);
  return (
    <Added value={setReceipt}>
      {receipt && (
        <p className="search-arrival" role="status">
          {receipt.inserted ? (
            <ShelfConfirmation title={receipt.name} />
          ) : (
            receipt.name + " is already in your library. Progress unchanged."
          )}
        </p>
      )}
      {children}
    </Added>
  );
}
