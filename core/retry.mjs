// ---------------------------------------------------------------------------
// Retry policy: 20s per-request timeout, 4 retries, exponential backoff with
// jitter, Retry-After honoured on 429/503.
//
// Split out from the fetch layer so the timing rules are unit-testable with a
// fake clock instead of by waiting real seconds.
// ---------------------------------------------------------------------------

export const RETRY_DEFAULTS = Object.freeze({
  timeoutMs: 20_000,
  maxRetries: 4, // = up to 4 retries AFTER the first attempt
  baseDelayMs: 500,
  maxDelayMs: 20_000,
});

/**
 * Exponential backoff with full jitter, capped.
 * `random` is injectable so tests are deterministic.
 */
export function backoffDelay(attempt, opts = {}, random = Math.random) {
  const { baseDelayMs, maxDelayMs } = { ...RETRY_DEFAULTS, ...opts };
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  // Full jitter: [0, exp]. Cheap and it avoids thundering herds on a shared CDN.
  return Math.floor(random() * exp);
}

/**
 * Parse a Retry-After header. Accepts delta-seconds and an HTTP date.
 * Returns milliseconds, or null when absent/unparseable.
 * `now` is injectable for tests.
 */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (/^\d+$/.test(s)) {
    const secs = parseInt(s, 10);
    return Math.min(secs * 1000, RETRY_DEFAULTS.maxDelayMs);
  }
  const when = Date.parse(s);
  if (Number.isNaN(when)) return null;
  return Math.max(0, Math.min(when - now, RETRY_DEFAULTS.maxDelayMs));
}

/**
 * Decide what to do with a response without touching the network.
 * Pure function: (status, headers) -> action, so tests can drive every branch.
 *
 * Returns { retry: boolean, afterMs: number|null, code?: string }
 */
export function classifyResponse(status, headers = {}, opts = {}) {
  if (status >= 200 && status < 300) return { retry: false, afterMs: null };
  if (status === 429 || status === 503) {
    return { retry: true, afterMs: parseRetryAfter(headers["retry-after"] ?? headers["Retry-After"]) };
  }
  // 5xx (except 503 handled above) and 408 are transient.
  if (status === 408 || (status >= 500 && status < 600)) {
    return { retry: true, afterMs: null };
  }
  // 403 is retried by the caller only after re-detection; not a blind retry.
  return { retry: false, afterMs: null };
}

/**
 * Run `fn(attempt)` with the retry policy.
 *
 * fn must throw an error with `.code` (see core/job.mjs ERROR) and optionally
 * `.retryAfterMs`. Aborts propagate immediately.
 *
 * @param {(attempt:number)=>Promise<any>} fn
 * @param {object} [opts]
 */
export async function withRetry(fn, opts = {}) {
  const cfg = { ...RETRY_DEFAULTS, ...opts };
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const random = opts.random || Math.random;
  const onRetry = opts.onRetry || (() => {});
  const shouldRetry =
    opts.shouldRetry || ((err) => err && (err.retryable === true || err.code === "TIMEOUT" || err.code === "NETWORK"));

  let lastErr;
  for (let attempt = 1; attempt <= cfg.maxRetries + 1; attempt++) {
    if (opts.signal && opts.signal.aborted) throw new Error("aborted");
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (opts.signal && opts.signal.aborted) throw err;
      if (attempt > cfg.maxRetries || !shouldRetry(err)) throw err;

      let delay =
        err && typeof err.retryAfterMs === "number" && err.retryAfterMs >= 0
          ? err.retryAfterMs
          : backoffDelay(attempt, cfg, random);
      // A Retry-After of 0 is legal; do not turn it into a no-op busy loop.
      if (delay === 0 && err && err.retryAfterMs == null) delay = 1;
      onRetry(attempt, delay, err);
      await sleep(delay);
    }
  }
  throw lastErr;
}

/**
 * A fetch with a hard timeout. MV3 fetch has no per-request timeout, and one
 * stalled socket otherwise hangs a job forever.
 */
export async function fetchWithTimeout(url, init = {}, timeoutMs = RETRY_DEFAULTS.timeoutMs) {
  const ac = new AbortController();
  const outer = init.signal;
  let onOuterAbort;
  if (outer) {
    if (outer.aborted) throw toAbort();
    onOuterAbort = () => ac.abort();
    outer.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } catch (err) {
    if (ac.signal.aborted && !(outer && outer.aborted)) {
      const e = new Error(`request timed out after ${timeoutMs}ms`);
      e.name = "TimeoutError";
      e.code = "TIMEOUT";
      e.retryable = true;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (outer && onOuterAbort) outer.removeEventListener("abort", onOuterAbort);
  }
}

function toAbort() {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}
