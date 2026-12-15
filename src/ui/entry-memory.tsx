import { createContext, useContext, useState, type ReactNode } from "react";

// A bounded, in-memory entry history keeps private search strings out of both URLs and storage.
function createEntries() {
  // Evict a whole visit, never just its filter while keeping a stale bookmark.
  const values = new Map<string, Map<string, string>>();
  return {
    read: (key: string, field: string) => values.get(key)?.get(field),
    save(key: string, field: string, text: string) {
      const fields = values.get(key) ?? new Map<string, string>();
      fields.set(field, text);
      values.delete(key);
      values.set(key, fields);
      if (values.size > 32) {
        const first = values.keys().next();
        if (!first.done) values.delete(first.value);
      }
    },
  };
}

const Entries = createContext<{ key: string; values: ReturnType<typeof createEntries> } | null>(
  null,
);

export function EntryMemory({ entry, children }: { entry: string; children: ReactNode }) {
  const [values] = useState(createEntries);
  return <Entries value={{ key: entry, values }}>{children}</Entries>;
}

export function useEntryText(field: string, initial: string) {
  const memory = useContext(Entries);
  // The URL can advance while the old page still accepts input. Save to the entry we read.
  const [key] = useState(() => memory?.key ?? "");
  const [value, setValue] = useState(() => memory?.values.read(key, field) ?? initial);
  return [
    value,
    (next: string) => {
      memory?.values.save(key, field, next);
      setValue(next);
    },
  ] as const;
}
