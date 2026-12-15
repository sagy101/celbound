import { useEffect, useState } from "react";
import { useViewing } from "../settings/viewing";
import type { Service } from "./listings";
import { linkableService } from "../../integrations/wikidata/providers";

export type SeriesLinks = Partial<Record<number, string>>;

// The parent resets this lookup when the title changes. It can stay mounted
// during a country change because only local subscription matches receive URLs.
export function useSeriesLinks(id: number, offers?: Service[]) {
  const { resolveSeries } = useViewing();
  const matches = offers?.filter(linkableService) ?? [];
  const eligible = matches.length > 0;
  const [result, setResult] = useState<SeriesLinks | "failed" | null>(null);
  useEffect(() => {
    if (!eligible || !resolveSeries || result) return;
    let current = true;
    void resolveSeries(id).then(
      (links) => {
        if (current) setResult(links);
      },
      () => {
        if (current) setResult("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [eligible, resolveSeries, result, id]);
  if (!eligible || !resolveSeries) return {};
  const links: SeriesLinks = {};
  if (result && result !== "failed") {
    for (const offer of matches) {
      const link = result[offer.id];
      if (link) links[offer.id] = link;
    }
  }
  return {
    links,
    message:
      result === "failed"
        ? "Series links unavailable."
        : !result
          ? "Checking series links…"
          : undefined,
  };
}
