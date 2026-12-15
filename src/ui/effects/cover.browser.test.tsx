import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { KeyVisualCard } from "./key-visual-card";
import { printJacket } from "./jacket";
import "../tokens.css";

function bluePoster() {
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 300;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Missing test canvas");
  ctx.fillStyle = "blue";
  ctx.fillRect(0, 0, 200, 300);
  return canvas.toDataURL();
}
const poster = bluePoster();
const button = page.getByRole("button", { name: "Open Rainfall" });
function mount(src = poster) {
  const host = document.createElement("div");
  host.dataset.stock = "canary";
  host.style.cssText = "width:358px;height:201px";
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn(),
    failed = vi.fn();
  flushSync(() => {
    root.render(
      <KeyVisualCard
        src={src}
        alt=""
        title="Rainfall"
        label="Open Rainfall"
        onOpen={open}
        onUnavailable={failed}
      />,
    );
  });
  return {
    open,
    failed,
    dispose: () => {
      root.unmount();
      host.remove();
    },
  };
}
let view: ReturnType<typeof mount>;
afterEach(() => {
  view.dispose();
  vi.restoreAllMocks();
});

// Sample the composed button, so a hidden poster or an empty WebGL canvas fails too.
async function captureCover() {
  const base64 = await button.screenshot({ save: false });
  const shot = new Image();
  shot.src = "data:image/png;base64," + base64;
  await shot.decode();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw Error("Missing test canvas");
  ctx.drawImage(shot, 0, 0, 100, 100);
  return ctx;
}

async function expectBlueCover() {
  const ctx = await captureCover();
  const [red, green, blue] = ctx.getImageData(50, 50, 1, 1).data;
  expect(blue).toBeGreaterThan(Math.max(red ?? 0, green ?? 0) + 80);
}

it("keeps the story available without a blank volume during decode", async () => {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(
    () => new Promise(() => undefined),
  );
  view = mount();
  expect(button.element().textContent).not.toContain("Open story");
  const cue = button.element().querySelector("svg");
  if (!cue) throw Error("Missing cover cue");
  expect(cue.getBoundingClientRect().width).toBeGreaterThanOrEqual(22);
  await button.click();
  expect(view.open).toHaveBeenCalledOnce();
});

it("shows an actual static poster when a cross-origin texture is refused", async () => {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockRejectedValueOnce(
    new DOMException("Blocked", "EncodingError"),
  );
  view = mount();
  await expect
    .poll(() => button.element().querySelector("img")?.crossOrigin, { timeout: 900 })
    .toBeNull();
  await expect.poll(() => button.element().textContent).toContain("Celbound");
  await expectBlueCover();
  expect(view.failed).not.toHaveBeenCalled();
});

it("returns the plate to the banner when neither image attempt works", async () => {
  view = mount("data:image/png;base64,AAAA");
  await expect.poll(() => view.failed.mock.calls.length).toBe(1);
  expect(button.element().querySelector("canvas")).toBeNull();
});

it("prints Celbound on the band and spine and paints the poster in WebGL", async () => {
  const text = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
  view = mount();
  const jacket = printJacket("Rainfall", "black", "white", "yellow");
  try {
    for (const texture of [jacket.band, jacket.spine]) {
      const imprint = text.mock.calls
        .filter((_, i) => {
          const ctx = text.mock.contexts[i];
          return ctx instanceof CanvasRenderingContext2D && ctx.canvas === texture.image;
        })
        .map(([label]) => label)
        .join("");
      expect(imprint).toContain("Celbound");
    }
  } finally {
    jacket.band.dispose();
    jacket.spine.dispose();
  }
  await expect
    .poll(() => button.element().querySelector("canvas")?.dataset.ready, { timeout: 5000 })
    .toBe("true");
  await expectBlueCover();
}, 10000);

it("fits vector artwork at its actual size instead of a partially uploaded texture", async () => {
  const vector =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="blue"/></svg>',
    );
  view = mount(vector);
  await expect.poll(() => button.element().querySelector(".cover-tab")).toBeNull();
  await expect
    .poll(() => button.element().querySelector("img")?.crossOrigin, { timeout: 1000 })
    .toBeNull();
  await expectBlueCover();
});

// Paper occupies the gap to the left of the blue poster when the jacket opens.
async function exposedPages() {
  const ctx = await captureCover();
  const row = ctx.getImageData(0, 50, 50, 1).data;
  let pages = 0;
  for (let i = 0; i < row.length; i += 4) {
    const [r = 0, g = 0, b = 0] = row.slice(i, i + 3);
    if (b > Math.max(r, g) + 80) return pages;
    if (Math.min(r, g, b) > 115 && Math.max(r, g, b) - Math.min(r, g, b) < 66) pages++;
  }
  throw Error("Missing printed jacket");
}

it("lifts the jacket to expose the paper on right tilt and closes it on Home", async () => {
  view = mount();
  await expect
    .poll(() => button.element().querySelector("canvas")?.dataset.ready, { timeout: 5000 })
    .toBe("true");
  button.element().focus();
  expect(await exposedPages()).toBeLessThan(4);
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(exposedPages, { timeout: 1700 }).toBeGreaterThanOrEqual(4);
  await userEvent.keyboard("{Home}");
  await expect.poll(exposedPages).toBeLessThan(4);
  await expectBlueCover();
}, 10000);

it("keeps the foot of the binding inside the plate on a left turn", async () => {
  view = mount();
  await expect
    .poll(() => button.element().querySelector("canvas")?.dataset.ready, { timeout: 5000 })
    .toBe("true");
  button.element().focus();
  const initial = await captureCover();
  const foot = initial.getImageData(0, 99, 100, 1).data;
  function blueWidth(ctx: CanvasRenderingContext2D) {
    const row = ctx.getImageData(0, 50, 100, 1).data;
    let count = 0;
    for (let i = 0; i < row.length; i += 4) {
      if ((row[i + 2] ?? 0) > 180 && (row[i] ?? 255) < 80) count++;
    }
    return count;
  }
  const width = blueWidth(initial);
  expect(width).toBeGreaterThan(0);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(async () => blueWidth(await captureCover())).toBeLessThan(width / 2);
  const turned = await captureCover();
  expect(turned.getImageData(0, 99, 100, 1).data).toEqual(foot);
}, 10000);

it("wraps the title band's stock between both ink rules on the spine", () => {
  const jacket = printJacket("Rainfall", "black", "white", "yellow");
  try {
    const spine: HTMLCanvasElement = jacket.spine.image;
    const context = spine.getContext("2d");
    if (!context) throw Error("Missing printed spine");
    const column = context.getImageData(spine.width / 2, 0, 1, spine.height).data;
    const stock = Array.from({ length: spine.height }, (_, row) => row).filter(
      (row) => row > spine.height / 2 && column[row * 4] === 255 && column[row * 4 + 2] === 0,
    );
    expect(stock.length).toBeGreaterThan(spine.height / 10);
    expect(column[((stock.at(0) ?? 0) - 1) * 4]).toBe(0);
    expect(column[((stock.at(-1) ?? 0) + 1) * 4]).toBe(0);
  } finally {
    jacket.band.dispose();
    jacket.spine.dispose();
  }
});
