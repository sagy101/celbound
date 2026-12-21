import { expect, it } from "vitest";
import { parseFragment } from "parse5";
import { jsonLd } from "./json-ld";

function entries(value: string, type = "application/ld+json") {
  const [script] = parseFragment('<script type="' + type + '">' + value + "</script>").childNodes;
  if (!script || !("tagName" in script)) throw Error("Expected a script");
  return jsonLd(script);
}

it("reads only the top-level entities of structured data scripts", () => {
  expect(entries('{"name":"A","other":{"name":"B"}}')).toEqual([
    { name: "A", other: { name: "B" } },
  ]);
  expect(entries('[{"@graph":[{"name":"C"}]},{"name":"D"}]')).toEqual([
    { name: "C" },
    { name: "D" },
  ]);
  expect(entries('{"name":"A"}', "text/plain")).toEqual([]);
  expect(entries('{"name"')).toEqual([]);
  expect(entries("[".repeat(20000) + "]".repeat(20000))).toEqual([]);
});
