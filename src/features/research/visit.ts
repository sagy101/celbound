// Every consent change invalidates mounted reporters and cached Discover
// editions together. Broadcast no settings, identity or interaction details.
export let generation = 0;
function connect() {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return null;
  try {
    const channel = new BroadcastChannel("celbound.discover");
    channel.onmessage = () => {
      generation++;
    };
    return channel;
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") return null;
    throw error;
  }
}
const channel = connect();

export function invalidateResearchVisits() {
  generation++;
  channel?.postMessage(null);
}

// Only notifications from other documents. The sender already has the server reply.
export function onResearchChange(check: () => void) {
  channel?.addEventListener("message", check);
  return () => {
    channel?.removeEventListener("message", check);
  };
}
