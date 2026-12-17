import { useId } from "react";
import type { VideoCandidate } from "../../lib/cinema";
import "./release-picker.css";

interface ReleasePickerProps {
  options: readonly VideoCandidate[];
  selected: number;
  onSelect: (index: number) => void;
}

const decimal = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 });
function fileSize(bytes: number | null) {
  if (bytes === null) return "Size unknown";
  if (bytes >= 1e9) return decimal.format(bytes / 1e9) + " GB";
  if (bytes >= 1e6) return decimal.format(bytes / 1e6) + " MB";
  if (bytes >= 1e3) return decimal.format(bytes / 1e3) + " kB";
  return String(bytes) + " B";
}

function fileDetails(filename: string) {
  const tags = filename.toLowerCase().split(/[. _()[\]-]+/u);
  const extension = tags.pop();
  const format = extension === "mp4" ? "MP4" : extension === "webm" ? "WebM" : "Format unknown";
  const episode = tags.findIndex((tag) => /^s\d+e\d+$/u.test(tag));
  const resolutions = tags.slice(episode + 1).filter((tag) => /^(480|720|1080|2160)p$/u.test(tag));
  return { format, quality: resolutions.length === 1 ? resolutions[0] : "Quality unknown" };
}

export function ReleasePicker({ options, selected, onSelect }: ReleasePickerProps) {
  const name = useId();
  if (options.length < 2 || options.length > 3) return null;
  return (
    <fieldset className="release-picker" aria-describedby={name}>
      <legend>Choose a release</legend>
      <div className="release-options">
        {options.map(({ filename, bytes }, index) => {
          const { quality, format } = fileDetails(filename);
          return (
            <label key={index}>
              <input
                type="radio"
                name={name}
                checked={selected === index}
                onChange={() => {
                  onSelect(index);
                }}
              />
              <span className="release-number">{String(index + 1).padStart(2, "0")}</span>
              <span className="release-file">
                <strong>{quality}</strong>
                <small>
                  {format} · {fileSize(bytes)}
                </small>
              </span>
              <span className="release-ready">Ready</span>
            </label>
          );
        })}
        {options[selected] && (
          <span
            aria-hidden="true"
            className="release-bookmark"
            style={{
              height: String(100 / options.length) + "%",
              transform: "translateY(" + String(selected * 100) + "%)",
            }}
          />
        )}
      </div>
      <small id={name}>The player checks audio and subtitles.</small>
    </fieldset>
  );
}
