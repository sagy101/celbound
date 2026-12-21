import { afterEach, expect, it, vi } from "vitest";
import { chooseForm } from "./choose-form";
const forms = [
  "type=search role=search path=find subject=series key=q",
  "type=text role=other path=search subject=other key=s",
];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("only sends closed labels for an ambiguous choice, never the source page", async () => {
  const request = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: '{"slot":1}' }] }),
    ),
  );
  vi.stubGlobal("fetch", request);
  vi.stubEnv("Claude_API_KEY", "");
  const signal = new AbortController().signal;
  expect(await chooseForm(forms, signal)).toBeNull();
  vi.stubEnv("Claude_API_KEY", "fixture");
  expect(await chooseForm(["raw", ...forms], signal)).toBeNull();
  expect(await chooseForm(forms.slice(1), signal)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  expect(await chooseForm(forms, signal)).toBe(0);
  expect(request).toHaveBeenCalledOnce();
  const body = request.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw Error("Missing setup request");
  expect(JSON.parse(body)).toMatchObject({
    model: "claude-haiku-5-5",
    output_config: { effort: "high" },
  });
  request.mockResolvedValueOnce(
    Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: '{"slot":3}' }] }),
  );
  expect(await chooseForm(forms, signal)).toBeNull();
});

it("retains manual setup when assistance times out or cannot select a form", async () => {
  vi.stubEnv("Claude_API_KEY", "fixture");
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new DOMException("", "TimeoutError"))
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: '{"slot":0}' }] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"slot":1,"href":"unexpected"}' }],
      }),
    );
  vi.stubGlobal("fetch", request);
  expect(await chooseForm(forms, AbortSignal.abort())).toBeNull();
  for (let i = 0; i < 4; i++)
    expect(await chooseForm(forms, new AbortController().signal)).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});
