import { comparisonBallots } from "./inputs";
import { checkIdentities, checkPublications, pilotEditions } from "./pilot-key";
import { freeze, publicationTime, type Frozen, type Snapshot } from "./snapshot";

export const pilotLimit = 20;

export async function pilot(manifests: Frozen[]) {
  const eligible = [];
  for (const manifest of manifests) {
    if (manifest.cases.length !== 1) throw Error("Use one frozen case per pilot input");
    const [edition] = pilotEditions(manifest, await comparisonBallots(manifest));
    if (edition) eligible.push({ ...edition, hash: manifest.sha256 });
  }
  // Only identical editions can share a publication time. Break their ties without using
  // paths, file order or any follow-up labels.
  eligible.sort(
    (a, b) =>
      publicationTime(a.snapshot) - publicationTime(b.snapshot) ||
      a.snapshot.caseId - b.snapshot.caseId ||
      a.hash.localeCompare(b.hash, "en-US"),
  );
  const distinct = new Map<string, Snapshot>();
  for (const { key, snapshot } of eligible) {
    if (!distinct.has(key)) distinct.set(key, snapshot);
  }
  const cases = [...distinct.values()].slice(0, pilotLimit);
  if (!cases.length) throw Error("No eligible editions for the pilot");
  // A duplicate may be the only record of a remapped alias. Include every
  // eligible publication through the final slot, including ties at its timestamp.
  const last = cases[pilotLimit - 1];
  const through = last ? publicationTime(last) : Infinity;
  const cohort = eligible.filter(({ snapshot }) => publicationTime(snapshot) <= through);
  checkPublications(cohort);
  checkIdentities(cohort.map(({ snapshot }) => snapshot));
  return {
    manifest: freeze(cases),
    counts: {
      raw: manifests.length,
      duplicate: eligible.length - distinct.size,
      ineligible: manifests.length - eligible.length,
      included: cases.length,
      deferred: distinct.size - cases.length,
    },
  };
}
