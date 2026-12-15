/** A one-time history import can fill gaps only while there is no explicit manual mark. */
export function mayImportWatch(lastManualChange: number | null) {
  return lastManualChange === null;
}
