export function clock(seconds: number) {
  const digits = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return digits(seconds / 60) + ":" + digits(seconds % 60);
}
