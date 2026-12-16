type ImageSize = "w92" | "w342" | "w500" | "w780" | "w1280";

export function tmdbImageUrl(size: ImageSize, path: string) {
  return `https://image.tmdb.org/t/p/${size}${path}`;
}
