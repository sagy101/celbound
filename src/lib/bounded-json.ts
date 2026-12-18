import type { z } from "zod";

// Count decoded bytes as they arrive. A compressed or absent Content-Length
// cannot tell us how much memory the parsed response might occupy.
export async function readBoundedJson<T>(
  response: Response,
  schema: z.ZodType<T>,
  limit = 1_048_576,
): Promise<T> {
  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (!response.ok || type !== "application/json" || !response.body) {
    await response.body?.cancel();
    throw Error("Expected a successful JSON response.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > limit) throw Error("JSON response exceeds size limit.");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
  return schema.parse(JSON.parse(text + decoder.decode()));
}
