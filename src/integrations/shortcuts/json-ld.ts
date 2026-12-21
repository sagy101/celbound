import type { DefaultTreeAdapterTypes } from "parse5";
import { z } from "zod";

const json = z.json();

// Inspect inert records only. Never load contexts or follow linked IDs.
export function jsonLd(script: DefaultTreeAdapterTypes.Element): z.core.util.JSONType[] {
  const type = script.attrs.find((attribute) => attribute.name === "type")?.value;
  if (script.tagName !== "script" || type?.toLowerCase().trim() !== "application/ld+json")
    return [];
  const first = script.childNodes[0];
  if (!first || !("value" in first) || first.value.length > 256_000) return [];
  try {
    const value = json.safeParse(JSON.parse(first.value));
    if (!value.success) return [];
    const items = Array.isArray(value.data) ? value.data : [value.data];
    return items.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const graph = item["@graph"];
      return Array.isArray(graph) ? graph : [item];
    });
  } catch (error) {
    // Invalid JSON or excessive nesting invalidates this optional script alone.
    if (error instanceof SyntaxError || error instanceof RangeError) return [];
    throw error;
  }
}
