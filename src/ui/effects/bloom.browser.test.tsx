import { expect, it } from "vitest";
import { renderBloom } from "./bloom-renderer";
it("prints luminance-dependent ink dots and releases all GPU work", async () => {
  const source = document.createElement("canvas");
  source.width = 80;
  source.height = 40;
  const ctx = source.getContext("2d");
  if (!ctx) throw new Error("Missing 2D canvas");
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, 40, 40);
  ctx.fillStyle = "white";
  ctx.fillRect(40, 0, 40, 40);
  const img = new Image();
  img.src = source.toDataURL();
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:80px;height:40px";
  document.body.append(canvas);
  try {
    const dispose = renderBloom(canvas, img, "#e6dcc8", "#17140f", performance.now() - 350);
    expect(dispose).toBeTypeOf("function");
    const gl = canvas.getContext("webgl2");
    if (!gl) throw new Error("Missing WebGL");
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let dark = 0,
      light = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if ((pixels[i] ?? 255) < 150) {
        if ((i / 4) % canvas.width < canvas.width / 2) dark++;
        else light++;
      }
    }
    expect(dark).toBeGreaterThan(80);
    expect(light).toBeLessThan(dark / 8);
    dispose?.();
    expect(gl.isContextLost()).toBe(true);
  } finally {
    canvas.remove();
  }
});
