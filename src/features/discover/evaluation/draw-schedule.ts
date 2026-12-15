// Keep each ballot and repetition together. Rotate the first policy so a transient
// fault or a warm connection cannot systematically favor the last configured arm.
export const schedule = "rotating-v1";

export function* matchedDraws<T>(policies: readonly T[], ballots: number, repeats: number) {
  let attempt = 0;
  for (let ballot = 0; ballot < ballots; ballot++) {
    for (let draw = 0; draw < repeats; draw++) {
      const round = ballot * repeats + draw;
      const first = round % policies.length;
      for (const policy of [...policies.slice(first), ...policies.slice(0, first)]) {
        yield { policy, ballot, round, attempt: attempt++ };
      }
    }
  }
}
