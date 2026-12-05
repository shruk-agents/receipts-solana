import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { rpcUrls, Solana } from '../src/data/solana.js';
import { ReceiptStore } from '../src/receipts.js';

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const servers: Server[] = [];

/** A local JSON-RPC endpoint. `blocked` mimics a provider that refuses getTokenLargestAccounts. */
async function rpc(blocked: boolean): Promise<string> {
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const { id, method } = JSON.parse(text);
    if (blocked) {
      response.writeHead(403, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Request blocked' }, id }));
      return;
    }
    expect(method).toBe('getTokenLargestAccounts');
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      jsonrpc: '2.0', id,
      result: { context: { slot: 1 }, value: [
        { address: mint, amount: '700', decimals: 0, uiAmount: 700, uiAmountString: '700' },
        { address: mint, amount: '300', decimals: 0, uiAmount: 300, uiAmountString: '300' },
      ] },
    }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

it('falls through a blocked provider to the next RPC endpoint over real HTTP', async () => {
  const blocked = await rpc(true);
  const working = await rpc(false);
  const store = new ReceiptStore();
  const result = await new Solana(store, false, [blocked, working]).largestAccounts(mint);
  expect(result.data).toEqual(['700', '300']);
  expect(result.receipt.endpoint).toBe(working + '/#getTokenLargestAccounts');
  // The saved response replays offline with the same receipt.
  expect(await new Solana(store, true).largestAccounts(mint)).toEqual(result);
});

it('names every endpoint that failed when none can answer', async () => {
  const first = await rpc(true);
  const second = await rpc(true);
  await expect(new Solana(new ReceiptStore(), false, [first, second]).largestAccounts(mint)).rejects.toThrow(
    'All RPC endpoints failed: ' + new URL(first).host + ' HTTP 403; ' + new URL(second).host + ' HTTP 403',
  );
});

it('reads the endpoint list from the environment', () => {
  expect(rpcUrls({ SOLANA_RPC_URL: 'https://a.test', SOLANA_RPC_URLS: 'https://b.test, https://a.test,,https://c.test' }))
    .toEqual(['https://a.test', 'https://b.test', 'https://c.test']);
  expect(rpcUrls({})).toEqual(['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']);
});
