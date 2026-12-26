// @effect-diagnostics globalDate:off
/** Keeps the undo of a queued message on screen until the message goes out. */
export function undoTime(sendsAt: number | undefined): { readonly duration?: number } {
  return sendsAt === undefined ? {} : { duration: Math.max(1, sendsAt - Date.now()) };
}

/** Says that a draft was approved, and when it goes out. */
export function describeApproval(state: string, sendsAt: number | undefined): string {
  if (state !== "pending_undo") return "Draft approved, not sent";
  if (sendsAt === undefined) return "Draft approved, goes out when you’re online";
  const seconds = Math.max(1, Math.round((sendsAt - Date.now()) / 1000));
  return `Draft approved, sending in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}`;
}
