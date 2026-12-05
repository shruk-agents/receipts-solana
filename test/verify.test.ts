import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { investigate } from '../src/investigate.js';
import { verifySnapshot } from '../src/verify.js';

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

afterEach(() => vi.unstubAllGlobals());

it('rebuilds the memo offline and rejects altered bodies, facts, and a planted narrative number', async () => {
  const fetch = vi.fn(() => { throw new Error('Unexpected live request'); });
  vi.stubGlobal('fetch', fetch);
  const { memo, responses } = await investigate(mint, { replay: true });
  const snapshot = JSON.parse(JSON.stringify({ version: 1, mint, mode: 'replay', ...memo, responses }));
  await expect(verifySnapshot(snapshot)).resolves.toEqual(memo);
  expect(fetch).not.toHaveBeenCalled();

  const changedBody = structuredClone(snapshot);
  changedBody.responses.price.body += ' ';
  await expect(verifySnapshot(changedBody)).rejects.toThrow('Invalid receipt or response hash');
  const changedFact = structuredClone(snapshot);
  changedFact.facts[0].value = '99999';
  await expect(verifySnapshot(changedFact)).rejects.toThrow('Memo does not match');
  await expect(verifySnapshot({ ...snapshot, narrative: 'Market cap is $999,999,999,999.' }))
    .rejects.toThrow('Generated notes contain an unverified number');
});

it('accepts grounded generated notes and drops a planted wrong number at CLI output', () => {
  const directory = mkdtempSync(join(tmpdir(), 'receipts-notes-'));
  try {
    const path = join(directory, 'generated.txt');
    const report = () => execFileSync(process.execPath, ['dist/cli.js', mint, '--json', '--narrative', path], {
      env: { ...process.env, RECEIPTS_MODE: 'replay' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const good = 'Market cap is $570,316,893.09.';
    writeFileSync(path, good);
    expect(JSON.parse(report()).narrative).toBe(good);
    writeFileSync(path, 'Market cap is $999,999,999,999.');
    const fallback = JSON.parse(report());
    expect(fallback.narrative).toBeUndefined();
    expect(fallback.facts.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
