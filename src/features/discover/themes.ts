export const spreadSize = 6;
export const seasonLimit = 18;
export const themes = [
  "For You",
  "Isekai",
  "Adventure",
  "Fantasy",
  "Mystery",
  "Romance",
  "Sports",
  "Sci-Fi",
  "Slice of Life",
  "Supernatural",
  "Action",
  "Comedy",
  "Drama",
  "Ecchi",
] as const;
export type Theme = (typeof themes)[number];

export function animeThemes(genres: readonly string[], safeTags: readonly string[] = []) {
  const labels = new Set([...genres, ...safeTags]);
  return themes.filter((theme) => theme !== "For You" && labels.has(theme));
}

export const categoryTarget = 2;
export const categoryLimit = categoryTarget * (themes.length - 1);
