import { browser } from 'wxt/browser';

let pendingRequests = 0;
let keepAlive: ReturnType<typeof setInterval> | undefined;

// Slow providers can be silent while generating their first token. Keep the MV3
// worker active only while provider operations are pending, including body reads.
export async function withProviderKeepAlive<T>(operation: () => Promise<T>): Promise<T> {
  if (pendingRequests++ === 0) {
    keepAlive = setInterval(() => {
      void browser.runtime.getPlatformInfo().catch(() => undefined);
    }, 25_000);
  }
  try {
    return await operation();
  } finally {
    pendingRequests--;
    if (pendingRequests === 0) {
      clearInterval(keepAlive);
      keepAlive = undefined;
    }
  }
}
