import crypto from 'node:crypto';
import { HttpError, log } from './http.js';

/**
 * Client for the FastAPI analytics service. Every call is a pure read-only computation, so retrying is safe (idempotent).
 * Timeout + bounded retry with exponential backoff; failures surface as a safe 503, never leaking internals.
 */
const base = () => process.env.ANALYTICS_URL ?? 'http://localhost:8000';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callAnalytics<T = any>(path: string, body: unknown, requestId?: string): Promise<T> {
  const timeoutMs = Number(process.env.ANALYTICS_TIMEOUT_MS ?? 3000);
  const maxAttempts = Number(process.env.ANALYTICS_RETRIES ?? 2) + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base()}${path}`, {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'content-type': 'application/json', 'x-request-id': requestId ?? crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      if (res.status >= 500) throw new Error(`upstream ${res.status}`);
      if (!res.ok) {
        // 4xx = our request was wrong; retrying cannot help
        log('error', 'analytics rejected request', { path, status: res.status, requestId });
        throw new HttpError(502, 'analytics_bad_request', 'Analytics service rejected the request');
      }
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      log('warn', 'analytics call failed', { path, attempt, requestId, err: String((e as Error)?.message ?? e) });
      if (attempt < maxAttempts) await sleep(Math.min(200 * 2 ** (attempt - 1), 1000));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new HttpError(503, 'analytics_unavailable', 'Analytics are temporarily unavailable. Please try again shortly.');
}
