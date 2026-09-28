import { DEFAULT_REQUEST_TIMEOUT_SECONDS, MAX_REQUEST_TIMEOUT_SECONDS } from './constants';

export function normalizeRequestTimeoutSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return DEFAULT_REQUEST_TIMEOUT_SECONDS;
  }
  // Only an explicit zero disables the deadline; small positive values still time out.
  return value === 0 ? 0 : Math.min(MAX_REQUEST_TIMEOUT_SECONDS, Math.max(1, Math.round(value)));
}
