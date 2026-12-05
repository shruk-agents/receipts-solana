import { readdir, readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { diffMemos } from './diff.js';
import { checkGrounding } from './grounding.js';
import { investigate } from './investigate.js';
import { makeSnapshot, verifySnapshot } from './verify.js';

const root = (path: string) => fileURLToPath(new URL('../' + path, import.meta.url));
const staticFiles: Record<string, [string, string]> = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
};
const maxBody = 8 * 1024 * 1024;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > maxBody) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk as Buffer);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object');
  return value;
}

const message = (error: unknown) => error instanceof Error ? error.message : 'Unknown error';

async function verify(snapshot: unknown) {
  try {
    const memo = await verifySnapshot(snapshot);
    return { ok: true as const, receipts: memo.receipts.length, facts: memo.facts.length, memo };
  } catch (error) {
    return { ok: false as const, error: message(error) };
  }
}

async function examples(): Promise<string[]> {
  try {
    return (await readdir(root('examples'))).filter((name) => /^[\w.-]+\.json$/.test(name)).sort();
  } catch {
    return [];
  }
}

async function route(request: IncomingMessage): Promise<{ status?: number; type?: string; data: unknown }> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const file = staticFiles[url.pathname];
  if (request.method === 'GET' && file) {
    return { type: file[1], data: await readFile(root(file[0])) };
  }
  if (request.method === 'GET' && url.pathname === '/api/examples') {
    return { data: { examples: await examples() } };
  }
  if (request.method === 'GET' && url.pathname.startsWith('/api/examples/')) {
    const name = decodeURIComponent(url.pathname.slice('/api/examples/'.length));
    if (!(await examples()).includes(name)) throw new HttpError(404, 'No such example');
    return { data: JSON.parse(await readFile(root('examples/' + name), 'utf8')) };
  }
  if (request.method !== 'POST') throw new HttpError(404, 'Not found');

  const input = await body(request);
  switch (url.pathname) {
    case '/api/investigate': {
      const mint = typeof input.mint === 'string' ? input.mint.trim() : '';
      const replay = input.mode !== 'live';
      // Keyless CoinGecko onchain calls return 401, so live mode without a key reads GeckoTerminal.
      const geckoTerminal = !replay && !process.env.COINGECKO_API_KEY && !process.env.COINGECKO_DEMO_KEY;
      try {
        const result = await investigate(mint, { replay, geckoTerminal });
        if (!result.memo.facts.length) {
          return { status: 502, data: { error: 'No receipt-backed facts available', failures: result.failures } };
        }
        return { data: makeSnapshot(mint, replay ? 'replay' : 'live', result) };
      } catch (error) {
        const detail = message(error);
        throw new HttpError(/ENOENT/.test(detail) ? 404 : 400, /ENOENT/.test(detail) ? 'No recorded snapshot for this mint' : detail);
      }
    }
    case '/api/verify':
      return { data: await verify(input.snapshot) };
    case '/api/ground': {
      const checked = await verify(input.snapshot);
      if (!checked.ok) return { data: { ok: false, error: 'Snapshot failed verification: ' + checked.error } };
      if (typeof input.narrative !== 'string') throw new HttpError(400, 'Expected narrative text');
      return { data: checkGrounding(input.narrative, checked.memo.facts) };
    }
    case '/api/diff': {
      const [before, after] = await Promise.all([verify(input.before), verify(input.after)]);
      if (!before.ok || !after.ok) {
        return { data: { ok: false, before: before.ok || before.error, after: after.ok || after.error } };
      }
      const minChangePercent = typeof input.minChangePercent === 'number' ? input.minChangePercent : 0;
      return { data: { ok: true, changes: diffMemos(before.memo, after.memo, { minChangePercent }) } };
    }
    default:
      throw new HttpError(404, 'Not found');
  }
}

function send(response: ServerResponse, status: number, type: string, data: unknown): void {
  const payload = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  response.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com",
  });
  response.end(payload);
}

/** Starts the local viewer on 127.0.0.1 and resolves with its URL. */
export function serve(port = 4173, host = '127.0.0.1'): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    route(request).then(
      ({ status = 200, type = 'application/json; charset=utf-8', data }) => send(response, status, type, data),
      (error: unknown) => send(response, error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 : 500,
        'application/json; charset=utf-8', { error: message(error) }),
    );
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const { port: bound } = server.address() as AddressInfo;
      resolvePromise({
        url: 'http://' + host + ':' + bound + '/',
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}
