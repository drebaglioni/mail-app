const LOST_CONNECTION =
  /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EPIPE|ENETUNREACH|ENETDOWN|EHOSTUNREACH|socket hang up|Premature close|network/;

/**
 * Detect transient network errors that should trigger retry/queuing
 * rather than permanent failure.
 */
export function isNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  return LOST_CONNECTION.test(message) || LOST_CONNECTION.test(code);
}
