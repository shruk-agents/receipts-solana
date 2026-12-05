import { address } from '@solana/kit';
import { fileURLToPath } from 'node:url';
import { CoinGecko } from './data/coingecko.js';
import { Solana } from './data/solana.js';
import { buildMemo, type MemoInputs } from './memo.js';
import { ReceiptStore } from './receipts.js';

interface Options {
  replay?: boolean;
  record?: boolean;
  geckoTerminal?: boolean;
  responses?: ReceiptStore;
}

export async function investigate(mint: string, { replay, record, geckoTerminal, responses }: Options = {}) {
  try {
    address(mint);
  } catch {
    throw new Error('Expected a base58 Solana mint address');
  }
  if (record && replay) throw new Error('Recording requires RECEIPTS_MODE=live');

  const path = fileURLToPath(new URL('../fixtures/' + mint + '/responses.json', import.meta.url));
  const store = responses ?? (replay ? await ReceiptStore.load(path) : new ReceiptStore());
  const gecko = new CoinGecko(store, replay, geckoTerminal);
  const solana = new Solana(store, replay);

  const inputs: MemoInputs = {};
  const completed: string[] = [];
  const failures: { label: string; detail: string }[] = [];

  async function gather<T>(label: string, fetch: () => Promise<T>, assign: (result: T) => void) {
    try {
      assign(await fetch());
      completed.push(label);
    } catch (error) {
      const detail = error instanceof SyntaxError ? 'Invalid JSON response' :
        error instanceof Error ? error.message : 'Unknown error';
      failures.push({ label, detail });
    }
  }

  const market = replay ? 'Market' : geckoTerminal ? 'GeckoTerminal' : 'CoinGecko';
  await gather(market + ' price', () => gecko.price(mint), (result) => { inputs.price = result; });
  await gather(market + ' token data', () => gecko.token(mint), (result) => { inputs.token = result; });
  await gather(market + ' token info', () => gecko.info(mint), (result) => { inputs.info = result; });
  await gather(market + ' pools', () => gecko.pools(mint), (result) => { inputs.pools = result; });
  await gather('Solana mint account', () => solana.mint(mint), (result) => { inputs.mint = result; });
  await gather('Solana largest token accounts', () => solana.largestAccounts(mint), (result) => { inputs.largest = result; });

  if (record && completed.length) await store.save(path);
  return { memo: buildMemo(inputs), completed, failures, responses: store.snapshot() };
}
