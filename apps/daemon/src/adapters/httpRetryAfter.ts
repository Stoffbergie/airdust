// @effect-diagnostics globalDate:off
const MAX_RETRY_AFTER_S = 3600;

/** Reads how long a rate-limited response asks to wait, in seconds or until a moment. */
export function parseRetryAfterMs(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const asked = Number(header);
  const seconds = Number.isNaN(asked) ? (Date.parse(header) - Date.now()) / 1000 : asked;
  if (!Number.isFinite(seconds)) return undefined;
  return Math.min(MAX_RETRY_AFTER_S, Math.max(1, seconds)) * 1000;
}
