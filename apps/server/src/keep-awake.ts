/** Render's free plan stops after 15 minutes without an incoming request. */
const EVERY_MS = 10 * 60_000;

/**
 * Requests the server's own public health check every 10 minutes. The request goes out and back in
 * through Render, so it counts as a visit and the service never sleeps. Does nothing without a URL.
 */
export function keepAwake(publicUrl: string | undefined, everyMs = EVERY_MS) {
  if (!publicUrl) return undefined;
  const url = new URL("/health", publicUrl).href;
  const timer = setInterval(() => {
    fetch(url, { signal: AbortSignal.timeout(30_000) })
      .catch((err: Error) => console.warn(`Keep-awake request to ${url} failed: ${err.message}`));
  }, everyMs);
  timer.unref();
  console.log(`Keep-awake: requesting ${url} every ${Math.round(everyMs / 60_000)} minutes`);
  return timer;
}
