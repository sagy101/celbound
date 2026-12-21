import "./nudity-notice.css";

const context = "Celbound advisory based on a catalog tag. No official age rating is implied.";

export function NudityNotice() {
  return (
    <span className="nudity-notice" role="note" aria-description={context} title={context}>
      18+ · Nudity
    </span>
  );
}
