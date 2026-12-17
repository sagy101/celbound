import type { PlaybackPreferences } from "../../lib/cinema";

const languages = new Map([
  ["ja", "ja"],
  ["jpn", "ja"],
  ["en", "en"],
  ["eng", "en"],
  ["he", "he"],
  ["heb", "he"],
]);

function choices(tags: string[], fallback: string) {
  const options = [{ value: fallback, index: -1 }];
  tags.forEach((tag, index) => {
    const value = languages.get(tag.toLowerCase().split("-")[0] ?? "");
    if (value && !options.some((option) => option.value === value)) options.push({ value, index });
  });
  return options;
}

export function chooseTracks(
  preferences: PlaybackPreferences,
  spoken: string[],
  captions: string[],
) {
  const audio = choices(spoken, "original");
  const subtitles = choices(captions, "off");
  const selected = {
    audio: audio.find((option) => option.value === preferences.audio)?.value ?? "original",
    subtitles: subtitles.find((option) => option.value === preferences.subtitles)?.value ?? "off",
  };
  // Browser track APIs can report a default without proving the original language.
  const prompt = selected.audio === "original" || selected.subtitles !== preferences.subtitles;
  return { audio, subtitles, selected, prompt };
}
