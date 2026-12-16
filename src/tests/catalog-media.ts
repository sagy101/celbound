import { onTestFinished } from "vitest";
import { cdp } from "vitest/browser";

// Disabling Fetch resumes paused requests. Answer the image and frame locally.
export async function serveCatalogMedia() {
  const browser = cdp();
  const artwork = btoa('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>');
  function respond({ requestId, resourceType }: { requestId: string; resourceType: string }) {
    const image = resourceType === "Image";
    void browser.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: image ? "image/svg+xml" : "text/html" }],
      body: image ? artwork : btoa("<!doctype html>"),
    });
  }
  browser.on("Fetch.requestPaused", respond);
  onTestFinished(async () => {
    await browser.send("Fetch.disable");
    browser.off("Fetch.requestPaused", respond);
  });
  await browser.send("Fetch.enable", {
    patterns: [
      { urlPattern: "https://image.tmdb.org/*" },
      { urlPattern: "https://www.youtube-nocookie.com/embed/*" },
    ],
  });
}
