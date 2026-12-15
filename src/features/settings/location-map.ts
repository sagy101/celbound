// Third-party notices ship in public/location-map-licenses.txt.
import { feature, featuresContaining, type Bbox } from "@rapideditor/country-coder";

// Include a margin for the simplified map even with a precise GPS fix.
// Use the smaller longitude scale at the poleward edge of the uncertainty box.
function bounds({ latitude, longitude, accuracy }: GeolocationCoordinates): Bbox | null {
  if (![latitude, longitude, accuracy].every(Number.isFinite) || accuracy < 0) return null;
  const dy = Math.max(2_000, accuracy) / 110_000;
  const edge = Math.abs(latitude) + dy;
  if (edge >= 90) return null;
  const dx = dy / Math.cos((edge * Math.PI) / 180);
  if (Math.abs(longitude) + dx >= 180) return null;
  return [longitude - dx, latitude - dy, longitude + dx, latitude + dy];
}

export function countryAt(coords: GeolocationCoordinates): string | null {
  const area = bounds(coords);
  if (!area) return null;
  const point: [number, number] = [coords.longitude, coords.latitude];
  const region = feature(point, {
    level: "territory",
    maxLevel: "country",
    withProp: "iso1A2",
  })?.properties;
  if (region?.isoStatus !== "official" || !region.iso1A2) return null;

  // A territory and its parent can both contain the center. Reject additional
  // regions intersecting the box rather than silently crossing a boundary.
  const center = featuresContaining(point);
  if (featuresContaining(area).some((part) => !center.includes(part))) return null;
  return region.iso1A2;
}
