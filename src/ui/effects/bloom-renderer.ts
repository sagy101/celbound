import fragment from "./shader.glsl?raw";
const vertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;
function color(value: string) {
  const hex = value.trim().replace("#", "");
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}
export function renderBloom(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  stock: string,
  ink: string,
  at: number,
) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const program = gl.createProgram(),
    texture = gl.createTexture();
  const shaders: WebGLShader[] = [];
  let frame = 0;
  const lost = () => {
    cancelAnimationFrame(frame);
    canvas.remove();
  };
  canvas.addEventListener("webglcontextlost", lost, { once: true });
  const dispose = () => {
    canvas.removeEventListener("webglcontextlost", lost);
    cancelAnimationFrame(frame);
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw new Error("WebGL shader unavailable");
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error("Screentone shader could not link");
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const dpr = Math.min(window.devicePixelRatio, 1.5);
    canvas.width = Math.ceil(canvas.clientWidth * dpr);
    canvas.height = Math.ceil(canvas.clientHeight * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const aspect = canvas.width / canvas.height / (image.naturalWidth / image.naturalHeight);
    gl.uniform2f(
      gl.getUniformLocation(program, "crop"),
      Math.min(1, aspect),
      Math.min(1, 1 / aspect),
    );
    gl.uniform3fv(gl.getUniformLocation(program, "ink"), color(ink));
    gl.uniform3fv(gl.getUniformLocation(program, "paper"), color(stock));
    gl.uniform1f(gl.getUniformLocation(program, "pixelRatio"), dpr);
    const progress = gl.getUniformLocation(program, "progress");
    const draw = (t: number) => {
      const p = Math.min(1, (t - at) / 320);
      if (gl.isContextLost()) return;
      gl.uniform1f(progress, p);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (p < 1) frame = requestAnimationFrame(draw);
    };
    draw(performance.now());
    return dispose;
  } catch {
    // A tainted still or a rejected GPU allocation keeps the CSS print already underneath.
    dispose();
    return null;
  }
}
