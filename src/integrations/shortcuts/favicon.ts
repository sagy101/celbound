import { crc32 } from "node:zlib";
import { readPublic } from "./http";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pixelLimit = 256;
const byteLimit = 18_000;

// Never store arbitrary site bytes. Keep one small, static PNG and drop metadata.
function png(data: Buffer) {
  if (data.length > byteLimit || !data.subarray(0, 8).equals(signature)) return;
  const keep: Buffer[] = [signature];
  let pixels = false;
  for (let start = 8; start + 12 <= data.length;) {
    const size = data.readUInt32BE(start);
    const end = start + size + 12;
    if (end > data.length) return;
    if (data.readUInt32BE(end - 4) !== crc32(data.subarray(start + 4, end - 4))) return;
    const kind = data.toString("latin1", start + 4, start + 8);
    if (start === 8) {
      if (kind !== "IHDR" || size !== 13) return;
      const width = data.readUInt32BE(16);
      const height = data.readUInt32BE(20);
      if (!width || !height || width > pixelLimit || height > pixelLimit) return;
    } else if (kind === "IHDR" || kind === "acTL") return;
    if (kind === "IDAT" && size) pixels = true;
    if (["IHDR", "PLTE", "IDAT", "tRNS", "IEND"].includes(kind))
      keep.push(data.subarray(start, end));
    if (kind === "IEND") {
      if (size || end !== data.length || !pixels) return;
      return "data:image/png;base64," + Buffer.concat(keep).toString("base64");
    }
    start = end;
  }
}

function iconData(bytes: Uint8Array) {
  const data = Buffer.from(bytes);
  if (data.length < 6 || data.readUInt32LE() !== 65536) return png(data);
  // ICO files often contain several PNGs. Do not try to decode arbitrary bitmaps.
  const count = data.readUInt16LE(4);
  if (count > 32 || data.length < 6 + 16 * count) return;
  for (let entry = 6; entry < 6 + 16 * count; entry += 16) {
    const length = data.readUInt32LE(entry + 8);
    const offset = data.readUInt32LE(entry + 12);
    if (offset < 6 + 16 * count || offset + length > data.length) continue;
    const icon = png(data.subarray(offset, offset + length));
    if (icon) return icon;
  }
}

export async function favicon(origin: string, iconUrl: string | undefined, signal: AbortSignal) {
  // One declared icon and the conventional path prevent a page from queuing requests.
  const fallback = origin + "/favicon.ico";
  const urls = iconUrl && iconUrl !== fallback ? [iconUrl, fallback] : [fallback];
  for (const url of urls) {
    if (signal.aborted) return;
    const result = await readPublic(url, signal, "image");
    const icon = result && iconData(result.bytes);
    if (icon) return icon;
  }
}
