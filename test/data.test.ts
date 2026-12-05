import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { CoinGecko } from '../src/data/coingecko.js';
import { Solana } from '../src/data/solana.js';
import { ReceiptStore } from '../src/receipts.js';

vi.mock('node:timers/promises', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:timers/promises')>(),
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  [{ COINGECKO_API_KEY: 'pro-placeholder', COINGECKO_DEMO_KEY: 'demo-placeholder' },
    'pro-api.coingecko.com', { 'x-cg-pro-api-key': 'pro-placeholder' }],
  [{ COINGECKO_DEMO_KEY: 'demo-placeholder' },
    'api.coingecko.com', { 'x-cg-demo-api-key': 'demo-placeholder' }],
  [{}, 'api.coingecko.com', {}],
])('uses the expected market host and header for %j', async (env, host, headers) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { attributes: { token_prices: { [mint]: '1.25' } } } }));
  vi.stubGlobal('fetch', fetch);

  const result = await new CoinGecko(new ReceiptStore(), false, false, env).price(mint);
  const endpoint = 'https://' + host + '/api/v3/onchain/simple/networks/solana/token_price/' + mint;
  expect(fetch.mock.calls[0]?.[0]).toBe(endpoint);
  expect(fetch.mock.calls[0]?.[1]?.headers).toEqual({ accept: 'application/json', ...headers });
  expect(result.data).toBe('1.25');
  expect(result.receipt).toMatchObject({ endpoint, params: {} });
});

it('backs off on HTTP 429 and captures the successful response', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '2' } }))
    .mockResolvedValueOnce(Response.json({ data: { attributes: { token_prices: { [mint]: '2' } } } }));
  vi.stubGlobal('fetch', fetch);

  await expect(new CoinGecko(new ReceiptStore(), false, false, {}).price(mint))
    .resolves.toMatchObject({ data: '2' });
  expect(delay).toHaveBeenCalledWith(2000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('records largest-account amounts and redacts an RPC URL with credentials', async () => {
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    expect(payload).toMatchObject({ method: 'getTokenLargestAccounts', params: [mint] });
    return Response.json({
      jsonrpc: '2.0',
      id: payload.id,
      result: {
        context: { slot: 42 },
        value: [{ amount: '10000000000000000001', decimals: 6, address: mint }],
      },
    });
  });
  vi.stubGlobal('fetch', fetch);
  const store = new ReceiptStore();

  const result = await new Solana(store, false, 'https://example.test/private-path?token=placeholder').largestAccounts(mint);
  expect(result.data).toEqual(['10000000000000000001']);
  expect(result.receipt.endpoint).toBe('https://example.test/[redacted]#getTokenLargestAccounts');
  // Kit omits the commitment option when it matches the RPC default.
  expect(result.receipt.params).toEqual([mint]);
  expect(await new Solana(store, true).largestAccounts(mint)).toEqual(result);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('requests the /info endpoint and retains only known comparison values', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: { attributes: {
    mint_authority: 'no',
    freeze_authority: 'unknown',
    holders: { distribution_percentage: { top_10: '32.9547' }, last_updated: '2026-12-05T00:00:00Z' },
  } } }));
  vi.stubGlobal('fetch', fetch);
  const result = await new CoinGecko(new ReceiptStore(), false, true).info(mint);
  expect(fetch.mock.calls[0]?.[0]).toBe('https://api.geckoterminal.com/api/v2/networks/solana/tokens/' + mint + '/info');
  expect(result.data).toEqual({
    mintAuthority: 'no', freezeAuthority: undefined, topTen: '32.9547', holdersUpdatedAt: '2026-12-05T00:00:00Z',
  });
});
