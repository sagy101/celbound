export function cardPose() {
  return { x: 0, y: 0, targetX: 0, targetY: 0, speedX: 0, speedY: 0 };
}
export type CardPose = ReturnType<typeof cardPose>;
export function stepPose(p: CardPose, elapsed: number) {
  // Substeps keep the spring stable after a missed frame.
  const dt = Math.min(1 / 30, Math.max(0, elapsed)) / 3;
  for (let i = 0; i < 3; i++) {
    p.speedX += ((p.targetX - p.x) * 155 - p.speedX * 17) * dt;
    p.speedY += ((p.targetY - p.y) * 155 - p.speedY * 17) * dt;
    p.x += p.speedX * dt;
    p.y += p.speedY * dt;
  }
  const moving =
    Math.abs(p.targetX - p.x) +
      Math.abs(p.targetY - p.y) +
      Math.abs(p.speedX) +
      Math.abs(p.speedY) >
    0.002;
  if (!moving) {
    p.x = p.targetX;
    p.y = p.targetY;
    p.speedX = 0;
    p.speedY = 0;
  }
  return moving;
}
