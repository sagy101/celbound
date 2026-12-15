import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { deferred } from "../../tests/deferred";
import { readPreferences } from "./commands";
import { locateCountry, readDeviceCountry } from "./location";
import { emptyPreferences } from "./preferences";
import { useViewingPreferences } from "./use-viewing-preferences";

vi.mock("./commands", () => ({ readPreferences: vi.fn() }));
vi.mock(import("./location"), async (original) => ({
  ...(await original()),
  locateCountry: vi.fn(),
}));

it("never reopens the account when a location prompt completes after leaving Settings", async () => {
  const answer = deferred<string>();
  vi.mocked(readPreferences).mockResolvedValue({ ...emptyPreferences, catalog: "tmdb-configured" });
  vi.mocked(locateCountry).mockReturnValue(answer.promise);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let result: Promise<string> | undefined;
  function Editor() {
    const { status, locate } = useViewingPreferences(true);
    return (
      <button
        disabled={status !== "ready"}
        onClick={() => {
          result = locate();
        }}
      >
        Locate
      </button>
    );
  }
  try {
    flushSync(() => {
      root.render(<Editor />);
    });
    await page.getByRole("button", { name: "Locate" }).click();
    root.unmount();
    answer.resolve("JP");
    await expect(result).rejects.toThrow();
    expect(readPreferences).toHaveBeenCalledOnce();
    expect(readDeviceCountry()).toBeNull();
  } finally {
    host.remove();
  }
});
