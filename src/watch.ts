import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { diffMemos, type Change } from './diff.js';
import { investigate } from './investigate.js';
import { makeSnapshot, verifySnapshot, type Snapshot } from './verify.js';

export interface WatchOptions {
  stateDir: string;
  replay?: boolean;
  geckoTerminal?: boolean;
  minChangePercent?: number;
  now?: () => Date;
  /** Replaces the data source, for tests. */
  source?: (mint: string) => ReturnType<typeof investigate>;
}

export type WatchStatus = 'baseline' | 'changed' | 'unchanged' | 'failed';

export interface WatchEvent {
  mint: string;
  at: string;
  status: WatchStatus;
  changes: Change[];
  snapshot?: string;
  snapshotSha256?: string;
  previous?: { snapshot: string; snapshotSha256: string; fetchedAt: string };
  /** Set when the previous snapshot no longer matches the run log or its own receipts. */
  previousRejected?: string;
  failures: { label: string; detail: string }[];
}

/** One line of `runs.jsonl`. Each line hashes the one before it, so edits or deletions break the chain. */
export interface LogEntry {
  seq: number;
  at: string;
  mint: string;
  status: WatchStatus;
  changes: number;
  minChangePercent: number;
  snapshot?: string;
  snapshotSha256?: string;
  previousSnapshotSha256?: string;
  prevHash: string;
  hash: string;
}

const genesis = '0'.repeat(64);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const logPath = (stateDir: string) => join(stateDir, 'runs.jsonl');

export async function readLog(stateDir: string): Promise<LogEntry[]> {
  let text: string;
  try {
    text = await readFile(logPath(stateDir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as LogEntry);
}

function entryHash(entry: Omit<LogEntry, 'hash'>): string {
  const { seq, at, mint, status, changes, minChangePercent, snapshot, snapshotSha256, previousSnapshotSha256, prevHash } = entry;
  return sha256(JSON.stringify([seq, at, mint, status, changes, minChangePercent, snapshot ?? null,
    snapshotSha256 ?? null, previousSnapshotSha256 ?? null, prevHash]));
}

async function loadSnapshot(stateDir: string, path: string, expectedSha: string): Promise<Snapshot> {
  const text = await readFile(resolve(stateDir, path), 'utf8');
  if (sha256(text) !== expectedSha) throw new Error('snapshot file hash differs from the run log');
  const snapshot = JSON.parse(text) as Snapshot;
  await verifySnapshot(snapshot);
  return snapshot;
}

/** Checks one round of mints, saves a verified snapshot for each, and logs what changed. */
export async function watchRound(mints: readonly string[], options: WatchOptions): Promise<WatchEvent[]> {
  const { stateDir, replay = false, geckoTerminal = false, minChangePercent = 1, now = () => new Date() } = options;
  const source = options.source ?? ((mint: string) => investigate(mint, { replay, geckoTerminal }));
  await mkdir(stateDir, { recursive: true });
  const log = await readLog(stateDir);
  const events: WatchEvent[] = [];

  for (const mint of mints) {
    const at = now().toISOString();
    const last = log.findLast((entry) => entry.mint === mint && entry.snapshot && entry.snapshotSha256);
    let previous: Snapshot | undefined;
    let previousRejected: string | undefined;
    if (last) {
      try {
        previous = await loadSnapshot(stateDir, last.snapshot!, last.snapshotSha256!);
      } catch (error) {
        previousRejected = error instanceof Error ? error.message : 'previous snapshot rejected';
      }
    }

    let event: WatchEvent;
    const result = await source(mint).catch((error: unknown) => error instanceof Error ? error : new Error('Unknown error'));
    if (result instanceof Error || !result.memo.facts.length) {
      event = {
        mint, at, status: 'failed', changes: [], previousRejected,
        failures: result instanceof Error ? [{ label: 'Investigation', detail: result.message }] : result.failures,
      };
    } else {
      const snapshot = makeSnapshot(mint, replay ? 'replay' : 'live', result);
      await verifySnapshot(snapshot);
      const text = JSON.stringify(snapshot, null, 2) + '\n';
      const directory = join(stateDir, mint);
      await mkdir(directory, { recursive: true });
      const file = join(directory, at.replace(/[:.]/g, '-') + '.json');
      await writeFile(file, text, { flag: 'wx', mode: 0o600 });
      const changes = previous ? diffMemos(previous, snapshot, { minChangePercent }) : [];
      event = {
        mint, at,
        status: previous ? (changes.length ? 'changed' : 'unchanged') : 'baseline',
        changes,
        snapshot: relative(stateDir, file),
        snapshotSha256: sha256(text),
        previous: previous && last ? {
          snapshot: last.snapshot!, snapshotSha256: last.snapshotSha256!,
          fetchedAt: earliest(previous),
        } : undefined,
        previousRejected,
        failures: result.failures,
      };
    }

    const prior = log.at(-1);
    const body: Omit<LogEntry, 'hash'> = {
      seq: (prior?.seq ?? 0) + 1, at, mint, status: event.status, changes: event.changes.length, minChangePercent,
      snapshot: event.snapshot, snapshotSha256: event.snapshotSha256,
      previousSnapshotSha256: event.previous?.snapshotSha256, prevHash: prior?.hash ?? genesis,
    };
    const entry: LogEntry = JSON.parse(JSON.stringify({ ...body, hash: entryHash(body) }));
    await appendFile(logPath(stateDir), JSON.stringify(entry) + '\n', { mode: 0o600 });
    log.push(entry);
    events.push(event);
  }
  return events;
}

/**
 * Re-checks a watch directory offline: the hash chain of the run log, the hash of every saved snapshot,
 * every snapshot's receipts, and the change count between consecutive snapshots of each mint.
 */
export async function auditLog(stateDir: string): Promise<{ entries: number; snapshots: number; changes: number }> {
  const log = await readLog(stateDir);
  if (!log.length) throw new Error('No run log in ' + stateDir);
  const latest = new Map<string, { snapshot: Snapshot; sha: string }>();
  let prevHash = genesis;
  let snapshots = 0;
  let changes = 0;
  for (const [index, entry] of log.entries()) {
    const { hash, ...body } = entry;
    if (entry.seq !== index + 1 || entry.prevHash !== prevHash || entryHash(body) !== hash) {
      throw new Error('Run log chain breaks at entry ' + (index + 1));
    }
    prevHash = hash;
    if (!entry.snapshot || !entry.snapshotSha256) continue;
    let snapshot: Snapshot;
    try {
      snapshot = await loadSnapshot(stateDir, entry.snapshot, entry.snapshotSha256);
    } catch (error) {
      throw new Error('Entry ' + entry.seq + ' (' + entry.snapshot + '): ' + (error instanceof Error ? error.message : 'invalid'));
    }
    if (snapshot.mint !== entry.mint) throw new Error('Entry ' + entry.seq + ' names a different mint');
    const before = latest.get(entry.mint);
    if (before && entry.previousSnapshotSha256 === before.sha) {
      const count = diffMemos(before.snapshot, snapshot, { minChangePercent: entry.minChangePercent }).length;
      if (count !== entry.changes) throw new Error('Entry ' + entry.seq + ' change count does not match its snapshots');
    }
    changes += entry.changes;
    latest.set(entry.mint, { snapshot, sha: entry.snapshotSha256 });
    snapshots++;
  }
  return { entries: log.length, snapshots, changes };
}

function earliest(snapshot: Snapshot): string {
  return snapshot.receipts.map(({ fetchedAt }) => fetchedAt).sort()[0] ?? '';
}
