// Shared only by the offline server preload and the Playwright test process.
export const remoteFixture = {
  token: "fictional-offline-server-token-only",
  link: "https://real-debrid.com/d/private-offline-link",
  intermediate: "https://handoff.download.real-debrid.com/redirect-only",
  download: "https://fixture.download.real-debrid.com/video",
  log: "provider-calls.txt",
};
