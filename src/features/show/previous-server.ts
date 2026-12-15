// A page left open during rollback can reach an older validator. Retrying
// the same payload would repeat the rejection until the tab reloads.
export function previousServer(error: Error, field: "action" | "addedAt" | "expected") {
  const code = field === "action" ? "invalid_type" : "unrecognized_keys";
  return (
    error.message.includes(JSON.stringify(code)) && error.message.includes(JSON.stringify(field))
  );
}
