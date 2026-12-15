import type { Icon } from "./primitives/icon";

export const destinations = [
  { label: "Up Next", href: "/", icon: "upNext", stock: "canary", key: "U" },
  { label: "Library", href: "/library", icon: "library", stock: "pink", key: "L" },
  { label: "Discover", href: "/discover", icon: "discover", stock: "cyan", key: "D" },
  { label: "Calendar", href: "/calendar", icon: "calendar", stock: "pulp", key: "C" },
] satisfies {
  label: string;
  href: string;
  icon: Parameters<typeof Icon>[0]["name"];
  stock: string;
  key: string;
}[];
