import type { DefaultTreeAdapterTypes as Tree } from "parse5";

export function attr(element: Tree.Element, name: string): string {
  return element.attrs.find((a) => a.name === name)?.value.trim() ?? "";
}

const inert = new Set(["script", "style", "template", "noscript"]);

// Walk untrusted markup in document order without recursing on its nesting depth.
// Script elements are available for structured data. Their content is never display text.
function* descendants(root: Tree.ParentNode) {
  const pending = root.childNodes.slice().reverse();
  for (let node = pending.pop(); node; node = pending.pop()) {
    yield node;
    if ("tagName" in node && !inert.has(node.tagName)) {
      for (const child of node.childNodes.toReversed()) pending.push(child);
    }
  }
}

export function* elements(root: Tree.ParentNode): Generator<Tree.Element> {
  for (const node of descendants(root)) {
    if ("tagName" in node) yield node;
  }
}

export function text(element: Tree.Element): string {
  if (inert.has(element.tagName)) return "";
  const parts: string[] = [];
  for (const node of descendants(element)) {
    if ("value" in node) parts.push(node.value);
    else if ("tagName" in node && node.tagName === "br") parts.push(" ");
  }
  return parts.join("").replace(/\s+/gu, " ").trim();
}

export function visible(node: Tree.Element, excludeLinks = false, includeNavigation = false) {
  let depth = 0;
  for (let el: Tree.ParentNode | null = node; el && "tagName" in el; el = el.parentNode) {
    if (
      ++depth > 64 ||
      (excludeLinks && (el.tagName === "a" || el.tagName === "button")) ||
      el.attrs.some((a) => a.name === "hidden") ||
      attr(el, "aria-hidden") === "true" ||
      (!includeNavigation && ["aside", "footer", "nav"].includes(el.tagName))
    )
      return false;
  }
  return true;
}
