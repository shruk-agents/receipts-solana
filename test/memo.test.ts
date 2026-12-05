import { expect, it } from 'vitest';
import { buildMemo, renderMemo, type MemoInputs } from '../src/memo.js';
import type { Receipt } from '../src/receipts.js';

function receipt(id: string, source: Receipt['source']): Receipt {
  return { id, source, endpoint: 'https://example.test', params: {}, fetchedAt: '2026-12-05T00:00:00Z', sha256: 'test' };
}

const inputs: MemoInputs = {
  price: { data: '1.005', receipt: receipt('price', 'coingecko') },
  token: { data: { supply: '100001', liquidity: '99999.999999999999999', marketCap: '400000' },
    receipt: receipt('market', 'coingecko') },
  pools: { data: [{ liquidity: '5' }, { liquidity: '1000.2' }], receipt: receipt('pools', 'coingecko') },
  mint: { data: { decimals: 2, supply: '100000', mintAuthority: 'mint address', freezeAuthority: 'freeze address' },
    receipt: receipt('mint', 'solana-rpc') },
  largest: { data: [...Array<string>(10).fill('6000'), '4000'], receipt: receipt('holders', 'solana-rpc') },
};

it('flags both live authorities, concentration, low liquidity, and suppresses supply drift within tolerance', () => {
  const memo = buildMemo(inputs);
  expect(memo.risks.map(({ receiptIds }) => receiptIds)).toEqual([
    ['market'], ['mint'], ['mint'], ['holders', 'mint'],
  ]);
  expect(memo.gaps).toEqual([]);
  expect(memo.facts).toContainEqual({ label: 'Onchain supply', value: '1000', unit: 'tokens', receiptId: 'mint' });
  expect(memo.facts).toContainEqual({
    label: 'Largest pool reserve on the returned page', value: '1000.2', unit: 'USD', receiptId: 'pools',
  });
  expect(memo.facts).toContainEqual({
    label: 'Top ten token-account share of supply', value: '60', unit: '%', receiptId: 'holders',
  });
  const markdown = renderMemo('mint', memo, []);
  expect(markdown).toContain('60% [^holders][^mint]');
  expect(markdown).toContain('Powered by CoinGecko API');
  expect(markdown).toContain('$400,000');
  expect(memo.crossChecks[0]).toMatchObject({ label: 'Supply', status: 'within tolerance' });
});

it('keeps thresholds strict and compares raw supply above the safe integer range', () => {
  const supply = '10000000000000000000';
  const memo = buildMemo({
    token: { ...inputs.token!, data: { supply, liquidity: '100000.0', marketCap: undefined } },
    mint: { ...inputs.mint!, data: { decimals: 6, supply, mintAuthority: null, freezeAuthority: null } },
    largest: { ...inputs.largest!, data: ['5000000000000000000'] },
  });
  expect(memo.risks).toEqual([]);
  expect(memo.gaps).toEqual([]);
  expect(memo.facts).toContainEqual({
    label: 'Onchain supply', value: '10000000000000', unit: 'tokens', receiptId: 'mint',
  });
});

it('reports missing inputs and skips a concentration whose numerator exceeds supply', () => {
  expect(buildMemo({}).crossChecks.map(({ status }) => status)).toEqual(Array(4).fill('not checked'));
  const memo = buildMemo({ mint: inputs.mint, largest: { ...inputs.largest!, data: ['100001'] } });
  expect(memo).toMatchObject({
    gaps: expect.arrayContaining([expect.stringContaining('balances exceed')]),
  });
  expect(memo.facts.find(({ label }) => label.includes('share'))).toBeUndefined();
});

it('handles zero supply without dividing by zero', () => {
  const memo = buildMemo({ mint: { ...inputs.mint!, data: { ...inputs.mint!.data, supply: '0' } }, largest: inputs.largest });
  expect(memo.gaps).toContain('Concentration check unavailable.');
});

it('cross-checks supply, both authorities, and fresh holder data with independent receipts', () => {
  const memo = buildMemo({
    ...inputs,
    token: { ...inputs.token!, data: { ...inputs.token!.data, supply: '100011' } },
    info: {
      data: { mintAuthority: 'no', freezeAuthority: 'yes', topTen: '62', holdersUpdatedAt: '2026-12-05T00:00:00Z' },
      receipt: receipt('info', 'coingecko'),
    },
  });
  expect(memo.crossChecks.map(({ status }) => status)).toEqual(['differ', 'differ', 'agree', 'differ']);
  expect(memo.risks).toContainEqual({
    message: 'Reported holder share differs from the largest token-account share.',
    receiptIds: ['info', 'holders', 'mint'],
  });
});

it('does not compare stale holders or unknown authority', () => {
  const memo = buildMemo({
    ...inputs,
    info: {
      data: { mintAuthority: undefined, freezeAuthority: 'yes', topTen: '62', holdersUpdatedAt: '2026-12-04T00:00:00Z' },
      receipt: receipt('info', 'coingecko'),
    },
  });
  expect(memo.crossChecks.map(({ status }) => status)).toEqual(['within tolerance', 'not checked', 'agree', 'not checked']);
});

it('credits RPC-only data and links on-chain CoinGecko calls to their source', () => {
  expect(buildMemo({ mint: inputs.mint }).attribution).toEqual(['Direct on-chain reads via Solana RPC']);
  const price = { ...inputs.price!, receipt: { ...inputs.price!.receipt, endpoint:
    'https://pro-api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/mint' } };
  expect(buildMemo({ price }).attribution).toEqual([
    '[On-chain data provided by GeckoTerminal](https://www.coingecko.com/en/api)',
  ]);
});
