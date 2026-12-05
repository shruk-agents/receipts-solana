import { setTimeout as delay } from 'node:timers/promises';

const retryBudgetMs = 10_000;

export async function fetchBody(url: string, init: RequestInit, retry429 = false): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      const code = (error as { cause?: { code?: unknown } }).cause?.code;
      const detail = typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? ' (' + code + ')' : '';
      throw new Error('Network request failed' + detail);
    }
    if (response.ok) {
      const bytes = await response.arrayBuffer();
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    }

    await response.body?.cancel();
    if (response.status !== 429 || !retry429 || attempt >= 2) {
      throw new Error('HTTP ' + response.status);
    }
    const retryAfter = response.headers.get('retry-after');
    const requestedDelay = retryAfter && (/^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - Date.now());
    const waitMs = Math.max(500 * 2 ** attempt, Number(requestedDelay) || 0);
    if (waitMs > retryBudgetMs) throw new Error('HTTP 429 (Retry-After exceeds retry window)');
    await delay(waitMs);
  }
}
