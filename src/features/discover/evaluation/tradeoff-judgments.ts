import { digest } from "./snapshot";

// Two context-isolated model reviews in opposite, shuffled orders.
// Remapped to original one-based slots offline. Never included in the prompt.
const rankings = [
  [
    [1, 2, 7, 5, 3, 8, 9, 4, 10, 6],
    [5, 1, 2, 7, 4, 8, 9, 3, 10, 6],
    [1, 5, 2, 7, 3, 8, 9, 4, 10, 6],
    [1, 5, 3, 7, 4, 8, 9, 2, 10, 6],
    [2, 1, 7, 3, 5, 8, 4, 9, 6, 10],
    [7, 1, 2, 3, 5, 8, 4, 9, 6, 10],
    [2, 1, 5, 3, 7, 8, 4, 9, 6, 10],
    [2, 1, 5, 3, 7, 8, 4, 9, 6, 10],
  ],
  [
    [1, 2, 7, 5, 3, 8, 4, 9, 10, 6],
    [5, 2, 1, 7, 4, 8, 3, 9, 10, 6],
    [1, 2, 5, 7, 3, 8, 4, 9, 10, 6],
    [1, 5, 3, 7, 4, 8, 2, 9, 10, 6],
    [2, 1, 7, 5, 3, 8, 4, 9, 6, 10],
    [7, 1, 2, 5, 3, 8, 4, 9, 6, 10],
    [2, 1, 5, 7, 3, 8, 4, 9, 6, 10],
    [1, 2, 5, 7, 3, 8, 4, 9, 6, 10],
  ],
];
export function tradeoffJudgments(index: number, slots: number[]) {
  if (digest(rankings) !== "4f2b39c9137c93816d415ef6288b22df46d6158d4492ee39113556404d72f607")
    throw Error("Changed tradeoff judgments");
  function review(i: number) {
    const order = rankings[i]?.[index];
    if (!order || new Set(order).size !== slots.length || order.length !== slots.length)
      throw Error("Incomplete review");
    return order.map((n) => {
      const id = slots[n - 1];
      if (!id) throw Error("Missing review slot");
      return id;
    });
  }
  return [review(0), review(1)] as const;
}
