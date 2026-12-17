// Discovery and provider validation must agree on candidate containers.
// The browser still needs to decode the tracks before playback can succeed.
export function isPlaybackFile(filename: string): boolean {
  return /^[^\\/\p{C}]{1,255}\.(?:mp4|webm|mkv)$/iu.test(filename);
}
