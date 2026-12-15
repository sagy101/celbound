import { expect, it } from "vitest";
import { cardPose, stepPose } from "./card-physics";
import { claimCanvas } from "./motion-policy";
it("moves towards a tilted target, stabilizes after long frames, and stops requesting frames", () => {
  const p = cardPose();
  expect(stepPose(p, 1)).toBe(false);
  p.targetX = 0.2;
  p.targetY = -0.6;
  p.speedY = 2;
  expect(stepPose(p, 2)).toBe(true);
  expect(p.x).toBeGreaterThan(0);
  expect(Math.abs(p.y)).toBeLessThan(0.6);
  for (let n = 0; n < 180; n++) stepPose(p, 1 / 60);
  expect(stepPose(p, 1 / 60)).toBe(false);
  expect([p.x, p.y, p.speedX, p.speedY]).toEqual([0.2, -0.6, 0, 0]);
});
it("allows one WebGL context at a time and releases it for the next card", () => {
  const first = claimCanvas();
  expect(first).toBeTypeOf("function");
  expect(claimCanvas()).toBeNull();
  first?.();
  const second = claimCanvas();
  expect(second).toBeTypeOf("function");
  second?.();
});
