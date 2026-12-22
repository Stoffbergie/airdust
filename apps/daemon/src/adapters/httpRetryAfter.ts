const MAX_RETRY_AFTER_S = 300;

/** Reads how long a rate-limited response asks to wait. */
export function parseRetryAfterMs(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  const seconds = Number(header ?? Number.NaN);
  if (!Number.isFinite(seconds)) return undefined;
  return Math.min(MAX_RETRY_AFTER_S, Math.max(1, seconds)) * 1000;
}
