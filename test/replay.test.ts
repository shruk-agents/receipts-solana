import { afterEach, expect, it, vi } from 'vitest';
import { checkGrounding } from '../src/grounding.js';
import { investigate } from '../src/investigate.js';
import { renderMemo } from '../src/memo.js';

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
afterEach(() => vi.unstubAllGlobals());

it('builds the same receipt-backed memo from actual responses with network calls disabled', async () => {
  const fetch = vi.fn(() => { throw new Error('Unexpected live request'); });
  vi.stubGlobal('fetch', fetch);

  const first = await investigate(mint, { replay: true });
  const second = await investigate(mint, { replay: true });
  expect(first).toEqual(second);
  expect(fetch).not.toHaveBeenCalled();
  expect(first.completed).toEqual(['Market price', 'Market token data', 'Market pools', 'Solana mint account']);
  expect(first.failures).toEqual([
    { label: 'Market token info', detail: 'No recorded response' },
    { label: 'Solana largest token accounts', detail: 'No recorded response' },
  ]);
  expect(first.memo.receipts).toHaveLength(4);
  const markdown = renderMemo(mint, first.memo, ['Solana largest token accounts unavailable.'], true);
  expect(markdown).toContain('Recorded snapshot.');
  expect(markdown).toContain('Concentration check unavailable.');
  expect(markdown).toContain('On-chain data provided by GeckoTerminal');
  expect(markdown).toContain('Supply | within tolerance');
  expect(markdown).toContain('Largest-holder concentration | not checked');
  expect(markdown).toContain('≈$570,316,893.09');
  for (const fact of first.memo.facts) {
    expect(first.memo.receipts.some(({ id }) => id === fact.receiptId)).toBe(true);
    expect(markdown).toContain('[^' + fact.receiptId + ']');
  }
  const numericFacts = markdown.split('\n').filter((line) => line.startsWith('- ') && line.includes(' | '))
    .map((line) => line.split(' | ')[1]!.split(' [^')[0])
    .join('\n');
  expect(checkGrounding(numericFacts, first.memo.facts)).toEqual({ ok: true, unmatched: [] });
});
