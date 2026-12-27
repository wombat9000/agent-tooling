const DEFAULT_MAX_RETRY_DELAY_MS = 60_000;
const NUMERIC_SECONDS_RE = /^\d+(?:\.\d+)?$/;

/** Parse an HTTP Retry-After header value (seconds or HTTP date) into bounded milliseconds. */
export function parseRetryAfterDelayMs(
  headerValue: string | null,
  nowMs: number = Date.now(),
  maxDelayMs: number = DEFAULT_MAX_RETRY_DELAY_MS,
): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }
  if (NUMERIC_SECONDS_RE.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) {
      return null;
    }
    return Math.min(Math.round(seconds * 1000), maxDelayMs);
  }
  const retryAtMs = Date.parse(trimmed);
  if (!Number.isFinite(retryAtMs)) {
    return null;
  }
  return Math.min(Math.max(0, retryAtMs - nowMs), maxDelayMs);
}
