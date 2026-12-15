import { useEntryText } from "../../ui/entry-memory";

const batch = 6;

export function usePickLimit(section: "archive" | "upcoming") {
  const [saved, save] = useEntryText(section + "-limit", String(batch));
  const limit = Number(saved);
  return {
    limit,
    more: () => {
      save(String(limit + batch));
    },
    reset: () => {
      save(String(batch));
    },
  };
}
