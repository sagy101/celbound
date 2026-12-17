const names = new Map(
  Object.entries({
    original: "Original",
    ja: "Japanese",
    en: "English",
    he: "Hebrew",
    off: "Off",
  }),
);

export function trackName(key: string) {
  return names.get(key) ?? key;
}
