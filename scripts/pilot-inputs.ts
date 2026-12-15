import { readdirSync, realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import {
  caseFile,
  maxWindowBytes,
  readCapture,
  readWindow,
  windowName,
} from "../src/features/discover/evaluation/pilot-window";
import { pilotDirectory, readPilotFile } from "../src/features/discover/evaluation/pilot-store";
import { privateManifest } from "./evaluation-files";

// Plain, individually supplied originals remain valid. Automated captures use
// a distinct envelope and require the entire private export in a single run.
export function pilotInputs(paths: string[], destination?: string) {
  const names = paths.map((path) => basename(path));
  if (!names.some((name) => caseFile.test(name) || name === windowName))
    return paths.map(privateManifest);
  const index = paths.find((path) => basename(path) === windowName);
  if (!index || names.filter((name) => name === windowName).length !== 1)
    throw Error("Expected one complete pilot window");
  const directory = dirname(resolve(index));
  const root = pilotDirectory(directory);
  if (destination && realpathSync(dirname(destination)) === root)
    throw Error("Save the assembled pilot outside the source directory");
  const actual = readdirSync(root);
  if (
    paths.some((path) => dirname(resolve(path)) !== directory) ||
    actual.length !== names.length ||
    actual.some((name) => !names.includes(name))
  )
    throw Error("Expected the whole private pilot directory");
  const window = readWindow(
    readPilotFile(index, maxWindowBytes),
    names.filter((name) => name !== windowName),
  );
  const files = new Map(window.files);
  const mappings = new Map(window.bindings);
  return paths
    .filter((path) => path !== index)
    .map((path) => {
      const capture = readCapture(readPilotFile(path));
      const key = basename(path, ".json").slice("case-".length);
      if (capture.sha256 !== files.get(key)) throw Error("Unexpected pilot case");
      for (const row of capture.cases) {
        for (const candidate of row.candidates) {
          if (candidate.tmdbId !== null && mappings.get(candidate.id) !== candidate.tmdbId)
            throw Error("Missing pilot evidence");
        }
      }
      return capture;
    });
}
