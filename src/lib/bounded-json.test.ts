import { expect, it } from "vitest";
import { z } from "zod";
import { readBoundedJson } from "./bounded-json";
const headers = { "Content-Type": "application/json; charset=utf-8" };
const schema = z.object({ ok: z.boolean() });
it("validates at the byte limit and rejects the next byte", async () => {
  await expect(readBoundedJson(Response.json({ ok: true }), schema, 11)).resolves.toEqual({
    ok: true,
  });
  await expect(readBoundedJson(Response.json({ ok: true }), schema, 10)).rejects.toThrow();
});
it("stops reading when a chunk crosses the decoded body limit", async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"ok":'));
      controller.enqueue(new TextEncoder().encode("true}"));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(readBoundedJson(new Response(stream, { headers }), schema, 10)).rejects.toThrow();
  expect(cancelled).toBe(true);
});
it.each([
  new Response(null, { headers }),
  new Response('{"ok":true}'),
  Response.json({ ok: true }, { status: 403 }),
  Response.json({ ok: 1 }),
  new Response(Uint8Array.of(34, 255, 34), { headers }),
])("rejects invalid responses %#", async (response) => {
  await expect(readBoundedJson(response, z.union([schema, z.string()]))).rejects.toThrow();
});
