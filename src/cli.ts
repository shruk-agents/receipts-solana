#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { diffMemos, renderChanges } from './diff.js';
import { checkGrounding } from './grounding.js';
import { makeSnapshot, verifySnapshot } from './verify.js';
import { investigate } from './investigate.js';
import { renderMemo } from './memo.js';
import { auditLog, watchRound, type WatchEvent } from './watch.js';

function loadEnv(): void {
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Removes `--name <value>` from args and returns the value. */
function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args.splice(index, 2)[1];
  if (!value || value.startsWith('--')) throw new Error('Expected ' + name + ' <value>');
  return value;
}

function flag(args: string[], name: string): boolean {
  const index = args.indexOf(name);
  if (index >= 0) args.splice(index, 1);
  return index >= 0;
}

function number(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error('Expected a non-negative number for ' + name);
  return parsed;
}

function replayMode(): boolean {
  const mode = process.env.RECEIPTS_MODE || 'live';
  if (mode !== 'live' && mode !== 'replay') throw new Error('Expected RECEIPTS_MODE=live or replay');
  return mode === 'replay';
}

function printEvent(event: WatchEvent): void {
  const name = event.mint.slice(0, 4) + '…' + event.mint.slice(-4);
  if (event.previousRejected) {
    console.log('! ' + name + ' previous snapshot rejected (' + event.previousRejected + '). Starting a new baseline.');
  }
  const failures = event.failures.map(({ label, detail }) => label + ' (' + detail + ')').join('; ');
  if (event.status === 'failed') {
    console.log('x ' + name + ' check failed at ' + event.at + ': ' + failures);
    return;
  }
  if (failures) console.log('! ' + name + " partial check at " + event.at + ": couldn't check " + failures);
  for (const { kind, label } of event.unchecked) {
    console.log("- [" + kind + "] " + label + ": couldn't check");
  }
  if (event.status === 'baseline') {
    console.log('= ' + name + ' baseline saved at ' + event.at + ' (' + event.snapshot + ')');
  } else if (event.status === 'unchanged') {
    console.log('= ' + name + ' no changes in comparable data since ' + event.previous!.fetchedAt + ' (previous snapshot verified)');
  } else {
    console.log('* ' + name + ' ' + event.changes.length + ' change' + (event.changes.length === 1 ? '' : 's') +
      ' since ' + event.previous!.fetchedAt + ' (previous snapshot verified)');
    console.log(renderChanges(event.changes));
    console.log('  before ' + event.previous!.snapshot + ' sha256 ' + event.previous!.snapshotSha256.slice(0, 12) + '…');
    console.log('  after  ' + event.snapshot + ' sha256 ' + event.snapshotSha256!.slice(0, 12) + '…');
  }
}

async function watch(args: string[]): Promise<void> {
  const interval = number(option(args, '--interval'), 300, '--interval');
  const rounds = number(option(args, '--rounds'), Infinity, '--rounds');
  const minChangePercent = number(option(args, '--min-change'), 1, '--min-change');
  const stateDir = option(args, '--state') ?? '.receipts-watch';
  const once = flag(args, '--once');
  const json = flag(args, '--json');
  const geckoTerminal = flag(args, '--geckoterminal');
  if (!args.length || args.some((arg) => arg.startsWith('--'))) {
    throw new Error('Usage: receipts watch <mint>... [--once] [--interval seconds] [--rounds n] ' +
      '[--min-change percent] [--state dir] [--json] [--geckoterminal]');
  }
  loadEnv();
  const replay = replayMode();
  const limit = once ? 1 : rounds;
  let stop = false;
  const controller = new AbortController();
  process.once('SIGINT', () => { stop = true; controller.abort(); });
  let failedRounds = 0;
  for (let round = 1; round <= limit && !stop; round++) {
    const events = await watchRound(args, { stateDir, replay, geckoTerminal, minChangePercent });
    for (const event of events) {
      if (json) console.log(JSON.stringify(event));
      else printEvent(event);
    }
    failedRounds = events.every(({ status }) => status === 'failed') ? failedRounds + 1 : 0;
    if (round >= limit) break;
    // Back off while every mint fails, up to one hour between rounds.
    const wait = Math.min(interval * 2 ** failedRounds, Math.max(interval, 3600));
    if (!json) console.log('  next check in ' + wait + 's');
    await delay(wait * 1000, undefined, { signal: controller.signal }).catch(() => undefined);
  }
  if (!json) console.log('Run log: ' + stateDir + '/runs.jsonl. Check it offline with: receipts audit --state ' + stateDir);
}

async function main(args: string[]): Promise<void> {
  if (args[0] === 'watch') return watch(args.slice(1));
  if (args[0] === 'audit') {
    const rest = args.slice(1);
    const stateDir = option(rest, '--state') ?? '.receipts-watch';
    if (rest.length) throw new Error('Usage: receipts audit [--state dir]');
    const { entries, snapshots, changes } = await auditLog(stateDir);
    console.log('Run log intact: ' + entries + ' entries, ' + snapshots + ' snapshots re-verified, ' +
      changes + ' reported changes re-derived.');
    return;
  }
  if (args[0] === 'diff') {
    const rest = args.slice(1);
    const minChangePercent = number(option(rest, '--min-change'), 0, '--min-change');
    if (rest.length !== 2) throw new Error('Usage: receipts diff <before.json> <after.json> [--min-change percent]');
    const [before, after] = await Promise.all(rest.map(async (path) => {
      const snapshot = JSON.parse(await readFile(path, 'utf8'));
      try {
        return await verifySnapshot(snapshot);
      } catch (error) {
        throw new Error(path + ': ' + (error instanceof Error ? error.message : 'invalid'));
      }
    }));
    const changes = diffMemos(before!, after!, { minChangePercent });
    console.log('Both snapshots verified offline. ' + changes.length + ' change' + (changes.length === 1 ? '' : 's') + '.');
    if (changes.length) console.log(renderChanges(changes));
    return;
  }
  if (args[0] === 'serve') {
    const rest = args.slice(1);
    const port = number(option(rest, '--port'), 4173, '--port');
    if (rest.length) throw new Error('Usage: receipts serve [--port n]');
    loadEnv();
    const { serve } = await import('./server.js');
    const { url } = await serve(port);
    console.log('Receipts viewer at ' + url);
    return;
  }
  if (args[0] === 'verify') {
    if (args.length !== 2) throw new Error('Usage: receipts verify <memo.json>');
    const memo = await verifySnapshot(JSON.parse(await readFile(args[1]!, 'utf8')));
    console.log('Verified ' + memo.receipts.length + ' response hashes and ' + memo.facts.length + ' facts offline.');
    return;
  }
  const narrativeIndex = args.indexOf('--narrative');
  const narrativePath = narrativeIndex < 0 ? undefined : args.splice(narrativeIndex, 2)[1];
  if (narrativeIndex >= 0 && (!narrativePath || narrativePath.startsWith('--'))) {
    throw new Error('Expected --narrative <generated-text-file>');
  }
  const record = args.includes('--record');
  const json = args.includes('--json');
  const geckoTerminal = args.includes('--geckoterminal');
  const positional = args.filter((arg) => !['--record', '--json', '--geckoterminal'].includes(arg));
  const mint = positional[0];
  if (!mint || positional.length !== 1 || (record && (json || narrativePath))) {
    throw new Error('Usage: npm run dd -- <mint> [--json] [--narrative <file>] [--geckoterminal] or ' +
      'npm run record -- <mint> [--geckoterminal]\n' +
      'Other commands: receipts verify | diff | watch | audit | serve');
  }

  loadEnv();
  const replay = replayMode();
  const mode = replay ? 'replay' : 'live';
  const { memo, completed, failures, responses } = await investigate(mint, { replay, record, geckoTerminal });
  const reportFailures = () => {
    for (const { label, detail } of failures) console.error(label + ' unavailable (' + detail + ').');
  };

  if (record) {
    for (const label of completed) console.log(label + ' recorded');
    reportFailures();
    console.log('Recorded ' + completed.length + ' responses. Unavailable ' + failures.length + '.');
    if (failures.length) process.exitCode = 1;
    return;
  }

  if (!memo.facts.length) {
    reportFailures();
    throw new Error('No receipt-backed facts available');
  }
  const unavailable = failures.map(({ label }) => label + ' unavailable.');
  let narrative: string | undefined;
  if (narrativePath) {
    const candidate = (await readFile(narrativePath, 'utf8')).trim();
    if (candidate && checkGrounding(candidate, memo.facts).ok) {
      narrative = candidate;
    } else {
      console.error('Generated notes rejected. Using the receipt-backed memo.');
    }
  }
  if (json) {
    console.log(JSON.stringify(makeSnapshot(mint, mode, { memo, completed, failures, responses }, narrative), null, 2));
  } else {
    if (!replay) reportFailures();
    console.log(renderMemo(mint, memo, unavailable, replay, narrative));
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
