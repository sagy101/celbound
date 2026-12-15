import { CanvasTexture, SRGBColorSpace } from "three";
function sheet(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing canvas for jacket lettering");
  return ctx;
}
function print(context: CanvasRenderingContext2D) {
  const texture = new CanvasTexture(context.canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
// A two-line imprint keeps the masthead legible on the narrow curved spine.
function imprint(ctx: CanvasRenderingContext2D, ink: string, paper: string, stock: string) {
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 168, 148);
  ctx.fillStyle = paper;
  ctx.font = '72px "Dela Gothic One", sans-serif';
  ctx.fillText("Cel", 12, 71, 138);
  ctx.fillStyle = stock;
  ctx.fillRect(10, 84, 148, 54);
  ctx.fillStyle = ink;
  ctx.font = '46px "Dela Gothic One", sans-serif';
  ctx.fillText("bound", 14, 126, 139);
}

// The paper band sits proud of the jacket. Fit a title on up to two balanced lines.
function titleLines(title: string) {
  if (title.length <= 18) return [title];
  const spaces = Array.from(title.matchAll(/\s+/g), (m) => m.index);
  const midpoint = title.length / 2;
  const cut = spaces.sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint))[0];
  return cut ? [title.slice(0, cut), title.slice(cut).trim()] : [title];
}
export function printJacket(title: string, ink: string, paper: string, stock: string) {
  const band = sheet(896, 204);
  band.fillStyle = stock;
  band.fillRect(0, 0, 896, 204);
  band.fillStyle = ink;
  band.fillRect(0, 0, 896, 6);
  band.fillRect(0, 190, 896, 14);
  band.save();
  band.translate(16, 32);
  band.rotate(-0.06);
  imprint(band, ink, paper, stock);
  band.restore();
  const lines = titleLines(title);
  band.fillStyle = ink;
  band.font = '900 78px "Zen Kaku Gothic New", sans-serif';
  lines.forEach((line, i) => {
    band.fillText(line, 222, lines.length === 1 ? 123 : 82 + i * 79, 640);
  });
  const spine = sheet(140, 1250);
  spine.fillStyle = paper;
  spine.fillRect(0, 0, 140, 1250);
  // Only the front half of the rounded binding is visible at rest.
  spine.fillStyle = ink;
  spine.fillRect(0, 0, 140, 120);
  spine.save();
  spine.translate(2, 5);
  spine.scale(72 / 168, 0.74);
  imprint(spine, ink, paper, stock);
  spine.restore();
  // Continue the obi around the curved spine, including its two ink rules.
  spine.fillStyle = ink;
  spine.fillRect(0, 989, 140, 195);
  spine.fillStyle = stock;
  spine.fillRect(0, 995, 140, 176);
  spine.fillStyle = ink;
  spine.translate(17, 137);
  spine.rotate(Math.PI / 2);
  spine.font = '900 52px "Zen Kaku Gothic New",sans-serif';
  spine.fillText(title, 0, 0, 802);
  return { band: print(band), spine: print(spine) };
}
