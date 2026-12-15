const reduced = "(prefers-reduced-motion: reduce)";
export function canAnimate() {
  return !document.hidden && motionAllowed();
}
export function motionAllowed() {
  const device: Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number } =
    navigator;
  return (
    !matchMedia(reduced).matches && !device.connection?.saveData && (device.deviceMemory ?? 4) > 2
  );
}
export function observeMotion(update: () => void) {
  const query = matchMedia(reduced);
  query.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    query.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", update);
  };
}
let leased = false;
// A second enhancement uses its HTML treatment while another study owns WebGL.
export function claimCanvas() {
  if (leased) return null;
  leased = true;
  return () => {
    leased = false;
  };
}
