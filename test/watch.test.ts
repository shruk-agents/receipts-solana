import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { diffMemos } from '../src/diff.js';
import { investigate } from '../src/investigate.js';
import { recordResponse, ReceiptStore } from '../src/receipts.js';
import { auditLog, readLog, watchRound } from '../src/watch.js';

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const fixture = join(import.meta.dirname, '../fixtures', mint, 'responses.json');
// A placeholder authority address for the synthetic "after" state. Not a real keypair.
const newAuthority = 'So11111111111111111111111111111111111111112';

/** Synthetic later state built from the recorded fixture: price moves 5% and a mint authority appears. */
async function laterStore(): Promise<ReceiptStore> {
  const source = await ReceiptStore.load(fixture);
  const store = new ReceiptStore();
  for (const [key, entry] of Object.entries(source.snapshot())) {
    let body = entry.body;
    if (key === 'price') {
      const parsed = JSON.parse(body);
      parsed.data.attributes.token_prices[mint] = '0.1804055';
      body = JSON.stringify(parsed);
    }
    if (key === 'mint') {
      const parsed = JSON.parse(body);
      parsed.result.value.data.parsed.info.mintAuthority = newAuthority;
      body = JSON.stringify(parsed);
    }
    const { source: kind, endpoint, params } = entry.receipt;
    store.put(key, body === entry.body ? entry : recordResponse({ source: kind, endpoint, params }, body));
  }
  return store;
}

let dir: string;
let clock: number;
const now = () => new Date(clock += 60_000);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'receipts-watch-'));
  clock = Date.parse('2026-12-05T12:00:00Z');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected live request'); }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it('reports a baseline, then nothing, then only the changes with receipts on both sides', async () => {
  const replay = (mintAddress: string) => investigate(mintAddress, { replay: true });
  const [first] = await watchRound([mint], { stateDir: dir, replay: true, source: replay, now });
  expect(first).toMatchObject({ status: 'baseline', changes: [] });
  const [second] = await watchRound([mint], { stateDir: dir, replay: true, source: replay, now });
  expect(second).toMatchObject({ status: 'unchanged', changes: [] });

  const later = await laterStore();
  const [third] = await watchRound([mint], {
    stateDir: dir, replay: true, now, source: (m) => investigate(m, { replay: true, responses: later }),
  });
  expect(third!.status).toBe('changed');
  const labels = third!.changes.map(({ kind, label }) => kind + ':' + label);
  expect(labels).toEqual([
    'fact:Token price',
    'fact:Mint authority',
    'risk:Mint authority can issue more tokens.',
  ]);
  const price = third!.changes[0]!;
  expect(price.percent).toBeCloseTo(5, 1);
  expect(price.beforeEvidence[0]!.sha256).not.toBe(price.afterEvidence[0]!.sha256);
  expect(third!.changes[2]).toMatchObject({ before: 'not flagged', after: 'flagged' });
  expect(third!.previous!.snapshotSha256).toBe(second!.snapshotSha256);

  await expect(auditLog(dir)).resolves.toEqual({ entries: 3, snapshots: 3, changes: 3 });
});

it('hides small numeric moves below the threshold but never hides a new risk flag', async () => {
  const before = (await investigate(mint, { replay: true })).memo;
  const after = (await investigate(mint, { replay: true, responses: await laterStore() })).memo;
  const changes = diffMemos(before, after, { minChangePercent: 10 });
  expect(changes.map(({ label }) => label)).toEqual(['Mint authority', 'Mint authority can issue more tokens.']);
});

it('detects an edited snapshot or run log entry', async () => {
  const replay = (mintAddress: string) => investigate(mintAddress, { replay: true });
  await watchRound([mint], { stateDir: dir, replay: true, source: replay, now });
  await watchRound([mint], { stateDir: dir, replay: true, source: replay, now });

  const [entry] = await readLog(dir);
  const path = join(dir, entry!.snapshot!);
  const original = readFileSync(path, 'utf8');
  writeFileSync(path, original.replace('"Token price"', '"Token  price"'));
  await expect(auditLog(dir)).rejects.toThrow('snapshot file hash differs from the run log');
  writeFileSync(path, original);

  const logFile = join(dir, 'runs.jsonl');
  const lines = readFileSync(logFile, 'utf8');
  writeFileSync(logFile, lines.replace('"changes":0', '"changes":5'));
  await expect(auditLog(dir)).rejects.toThrow('Run log chain breaks at entry 1');
  writeFileSync(logFile, lines);
  await expect(auditLog(dir)).resolves.toMatchObject({ entries: 2 });

  // A tampered latest snapshot is reported and a fresh baseline is taken.
  const latest = (await readLog(dir)).at(-1)!;
  writeFileSync(join(dir, latest.snapshot!), '{}');
  const [event] = await watchRound([mint], { stateDir: dir, replay: true, source: replay, now });
  expect(event).toMatchObject({ status: 'baseline', previousRejected: 'snapshot file hash differs from the run log' });
  expect(readdirSync(join(dir, mint))).toHaveLength(3);
});

it('logs a failed check without writing a snapshot', async () => {
  const [event] = await watchRound([mint], {
    stateDir: dir, now, source: () => Promise.reject(new Error('All RPC endpoints failed')),
  });
  expect(event).toMatchObject({ status: 'failed', failures: [{ label: 'Investigation', detail: 'All RPC endpoints failed' }] });
  const [entry] = await readLog(dir);
  expect(entry).toMatchObject({ seq: 1, status: 'failed', changes: 0 });
  expect(entry!.snapshot).toBeUndefined();
});

it('reports a partial HTTP 429 as unchecked while retaining verified changes', async () => {
  const path = join(import.meta.dirname, '../examples/jup-live-after.json');
  const recorded = ReceiptStore.fromSnapshot(JSON.parse(readFileSync(path, 'utf8')).responses);
  const replay = (m: string) => investigate(m, { replay: true, responses: recorded });
  await watchRound([mint], { stateDir: dir, now, replay: true, source: replay });

  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const { method, id } = JSON.parse(String(init.body));
      if (method !== 'getAccountInfo') return new Response(null, { status: 503 });
      return Response.json({ ...JSON.parse(recorded.get('mint').body), id });
    }
    if (url.endsWith('/token_price/' + mint)) {
      const price = JSON.parse(recorded.get('price').body);
      price.data.attributes.token_prices[mint] = '0.20';
      return Response.json(price);
    }
    if (url.endsWith('/info')) return new Response(recorded.get('info').body);
    if (url.endsWith('/pools')) return new Response(recorded.get('pools').body);
    return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
  }));

  const [partial] = await watchRound([mint], { stateDir: dir, now, geckoTerminal: true });
  expect(partial).toMatchObject({
    status: 'changed',
    failures: expect.arrayContaining([
      { label: 'GeckoTerminal token data', detail: 'HTTP 429 (Retry-After exceeds retry window)' },
    ]),
  });
  expect(partial!.changes.map(({ label }) => label)).toEqual(['Token price']);
  expect(partial!.unchecked).toEqual([
    { kind: 'fact', label: 'Market cap' },
    { kind: 'fact', label: 'Token liquidity across pools' },
    { kind: 'fact', label: 'GeckoTerminal supply' },
    { kind: 'cross-check', label: 'Supply' },
  ]);

  const [recovered] = await watchRound([mint], { stateDir: dir, now, replay: true, source: replay });
  expect(recovered!.changes.map(({ label }) => label)).toEqual(['Token price']);
  expect(recovered!.unchecked).toEqual([]);
  await expect(auditLog(dir)).resolves.toEqual({ entries: 3, snapshots: 3, changes: 2 });
});
