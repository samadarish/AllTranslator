import { UNLIMITED_CACHE_DAYS } from './constants';

export async function cacheHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function expirationCutoff(days: number): number {
  return days === UNLIMITED_CACHE_DAYS ? -Infinity : Date.now() - days * 86_400_000;
}
