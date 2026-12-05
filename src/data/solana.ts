import { address, createSolanaRpcFromTransport, type RpcResponse } from '@solana/kit';
import { object, recordResponse, type RecordedResponse, type ReceiptStore, type Result } from '../receipts.js';
import { fetchBody } from './http.js';

const commitment = 'finalized';
export const defaultRpcs = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];

/**
 * RPC endpoints in the order they are tried. `SOLANA_RPC_URLS` takes a comma-separated list,
 * `SOLANA_RPC_URL` a single endpoint. Both can be set; the single endpoint goes first.
 */
export function rpcUrls(env: NodeJS.ProcessEnv = process.env): string[] {
  const urls = [env.SOLANA_RPC_URL, ...(env.SOLANA_RPC_URLS ?? '').split(',')]
    .map((url) => url?.trim())
    .filter((url): url is string => Boolean(url));
  return urls.length ? [...new Set(urls)] : defaultRpcs;
}

export interface MintAccount {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: string;
  decimals: number;
}

export class Solana {
  constructor(
    private readonly store: ReceiptStore,
    private readonly replay = false,
    urls: string | string[] = rpcUrls(),
  ) {
    this.urls = typeof urls === 'string' ? [urls] : urls;
    if (!this.urls.length) throw new Error('Expected at least one Solana RPC endpoint');
  }

  private readonly urls: string[];

  // https://solana.com/developers/docs/rpc/http/getaccountinfo
  mint(mint: string): Promise<Result<MintAccount>> {
    return this.call('mint', async (rpc) => {
      const { value } = await rpc.getAccountInfo(address(mint), { encoding: 'jsonParsed', commitment }).send();
      const data = object(value?.data);
      const parsed = object(data.parsed);
      if (parsed.type !== 'mint' || (data.program !== 'spl-token' && data.program !== 'spl-token-2022')) {
        throw new Error('Account is not a parsed SPL token mint');
      }
      const { mintAuthority, freezeAuthority, supply, decimals } = object(parsed.info);
      if (
        typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255 ||
        (mintAuthority !== null && typeof mintAuthority !== 'string') ||
        (freezeAuthority !== null && typeof freezeAuthority !== 'string')
      ) throw new Error('Invalid parsed mint fields');
      return { mintAuthority, freezeAuthority, supply: amount(supply), decimals };
    });
  }

  // https://solana.com/developers/docs/rpc/http/gettokenlargestaccounts
  largestAccounts(mint: string): Promise<Result<string[]>> {
    return this.call('largest-accounts', async (rpc) => {
      const { value } = await rpc.getTokenLargestAccounts(address(mint), { commitment }).send();
      if (!Array.isArray(value)) throw new Error('Expected largest token accounts');
      return value.map((account) => amount(account.amount));
    });
  }

  private async call<T>(
    key: string,
    invoke: (rpc: ReturnType<typeof createSolanaRpcFromTransport>) => Promise<T>,
  ): Promise<Result<T>> {
    if (this.replay) return this.attempt(key, invoke);
    // Try each endpoint in order. A blocked, rate-limited, or failing provider falls through to the next one.
    const errors: string[] = [];
    for (const url of this.urls) {
      try {
        return await this.attempt(key, invoke, url);
      } catch (error) {
        errors.push(new URL(receiptUrl(url)).host + ' ' + (error instanceof Error ? error.message : 'failed'));
      }
    }
    throw new Error(errors.length === 1 ? errors[0]! : 'All RPC endpoints failed: ' + errors.join('; '));
  }

  private async attempt<T>(
    key: string,
    invoke: (rpc: ReturnType<typeof createSolanaRpcFromTransport>) => Promise<T>,
    url?: string,
  ): Promise<Result<T>> {
    let entry: RecordedResponse | undefined;
    const rpc = createSolanaRpcFromTransport(async <TResponse>({ payload }: { payload: unknown }) => {
      const { method, params, id } = object(payload);
      if (typeof method !== 'string' || !Array.isArray(params)) throw new Error('Invalid RPC request');
      entry = url === undefined
        ? this.store.get(key)
        : recordResponse(
          { source: 'solana-rpc', endpoint: receiptUrl(url) + '#' + method, params },
          await fetchBody(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          }),
        );
      if (entry.receipt.source !== 'solana-rpc' || !entry.receipt.endpoint.endsWith('#' + method) ||
          JSON.stringify(entry.receipt.params) !== JSON.stringify(params)) {
        throw new Error('Recorded RPC request does not match');
      }
      const envelope = object(JSON.parse(entry.body));
      if (envelope.jsonrpc !== '2.0' || (!this.replay && envelope.id !== id)) {
        throw new Error('Invalid RPC response envelope');
      }
      if (envelope.error) {
        const code = object(envelope.error).code;
        throw new Error(typeof code === 'number' ? 'RPC error ' + code : 'RPC error');
      }
      return envelope as RpcResponse<TResponse>;
    });
    const data = await invoke(rpc);
    if (!entry) throw new Error('RPC response was not captured');
    if (!this.replay) this.store.put(key, entry);
    return { data, receipt: entry.receipt };
  }
}

function amount(value: unknown): string {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error('Invalid raw token amount');
  return value;
}

function receiptUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
  } catch {
    throw new Error('Invalid SOLANA_RPC_URL');
  }
  // Provider URLs can carry credentials in path segments, query parameters, or userinfo.
  return url.origin + (url.pathname === '/' && !url.search ? '/' : '/[redacted]');
}
