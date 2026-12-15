type Target = string | number | { id: number; season: number };
function identity(input: Target) {
  return typeof input === "object" ? String(input.id) + "/" + String(input.season) : input;
}

// Coalesce overlapping public catalog reads. Never retain a completed result
// or share an authenticated preference read or a write.
export function sharedRead<Key extends Target, Value>(read: (key: Key) => Promise<Value>) {
  const pending = new Map<number | string, Promise<Value>>();
  return (input: Key) => {
    const key = identity(input);
    const current = pending.get(key);
    if (current) return current;
    const request = read(input).finally(() => {
      pending.delete(key);
    });
    pending.set(key, request);
    return request;
  };
}
