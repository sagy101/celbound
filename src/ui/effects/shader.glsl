#version 300 es
precision mediump float;
uniform sampler2D still;
uniform vec2 crop;
uniform vec3 ink;
uniform vec3 paper;
uniform float progress;
uniform float pixelRatio;
in vec2 uv;
out vec4 color;
void main() {
  vec3 original = texture(still, (uv - 0.5) * crop + 0.5).rgb;
  float luma = dot(original, vec3(0.2126, 0.7152, 0.0722));
  vec2 grid = gl_FragCoord.xy / (4.6 * pixelRatio);
  vec2 cell = fract(mat2(0.966,-0.259,0.259,0.966) * grid) - 0.5;
  float dotInk = 1.0 - smoothstep(0.0, 0.13, length(cell) - (0.57 * (1.0 - luma)));
  vec3 toned = mix(paper, ink, dotInk);
  float distanceToTick = length((uv - vec2(0.90, 0.04)) * vec2(1.0, 0.65));
  float wipe = smoothstep(distanceToTick - 0.08, distanceToTick + 0.06, progress * 1.35);
  color = vec4(mix(original, toned, wipe), 1.0);
}
