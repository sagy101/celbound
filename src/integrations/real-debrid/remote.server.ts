import "@tanstack/react-start/server-only";
import { device, type RealDebrid } from "./client";
import { remoteMedia } from "./remote-media.server";
import { authorize } from "./transport";

export async function connectRemoteDebrid(token: string, signal: AbortSignal): Promise<RealDebrid> {
  return device(await authorize(token, signal, "remote"), remoteMedia);
}
