interface Observation<T> {
  start: number;
  end: number;
  value: T;
}

// Preserve title links across the full sample, including rows with no contribution
// to this metric. Only scored observations supply windows, weights and values.
export function observationGroups<Id, T>(
  rows: { titles: Iterable<Id>; observation: Observation<T> | null }[],
) {
  const groups: { end: number; titles: Set<Id>; values: T[] }[] = [];
  // Process all title-only rows first, then merge intersecting windows chronologically.
  const start = (row: (typeof rows)[number]) => row.observation?.start ?? -1;
  for (const row of rows.toSorted((a, b) => start(a) - start(b))) {
    const { observation } = row;
    const titles = new Set(row.titles);
    const values = observation ? [observation.value] : [];
    let end = observation?.end ?? -1;
    for (const [i, prior] of [...groups.entries()].reverse()) {
      if (start(row) >= prior.end && ![...prior.titles].some((id) => titles.has(id))) continue;
      for (const id of prior.titles) titles.add(id);
      end = Math.max(end, prior.end);
      values.push(...prior.values);
      groups.splice(i, 1);
    }
    groups.push({ end, titles, values });
  }
  return groups.flatMap(({ values }) => (values.length ? [values] : []));
}
