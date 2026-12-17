// Shared only by the offline server preload and the Playwright test process.
export const remoteFixture = {
  token: "fictional-offline-server-token-only",
  link: "https://real-debrid.com/d/private-offline-link",
  intermediate: "https://handoff.download.real-debrid.com/redirect-only",
  download: "https://fixture.download.real-debrid.com/video",
  log: "provider-calls.txt",
};

export function remoteRelease(matroska: boolean) {
  return {
    id: "remote",
    hash: "a".repeat(40),
    filename: matroska
      ? "Sky.Courier.S01E02.The.Old.Hangar.1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-ToonsHub.mkv"
      : "Sky Courier 2024 S01E02.webm",
    bytes: matroska ? 755 : 751,
    contentType: matroska ? "video/x-matroska" : "video/webm",
    link: remoteFixture.link,
    download: remoteFixture.download,
  };
}
