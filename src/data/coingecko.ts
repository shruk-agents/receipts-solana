import { atScale, parseDecimal } from '../decimal.js';
import { object, recordResponse, type ReceiptStore, type Result } from '../receipts.js';
import { fetchBody } from './http.js';

type TokenInfo = {
  supply: string | undefined;
  liquidity: string | undefined;
  marketCap: string | undefined;
};
type Authority = 'yes' | 'no';
type TokenChecks = {
  mintAuthority: Authority | undefined;
  freezeAuthority: Authority | undefined;
  topTen: string | undefined;
  holdersUpdatedAt: string | undefined;
};
type Pool = { liquidity: string | undefined };

const terminalBase = 'https://api.geckoterminal.com/api/v2';

export class CoinGecko {
  private readonly base: string;
  private readonly headers: Record<string, string> = { accept: 'application/json' };

  constructor(
    private readonly store: ReceiptStore,
    private readonly replay = false,
    geckoTerminal = false,
    env: NodeJS.ProcessEnv = process.env,
  ) {
    if (geckoTerminal) {
      this.base = terminalBase;
    } else if (env.COINGECKO_API_KEY) {
      this.base = 'https://pro-api.coingecko.com/api/v3/onchain';
      this.headers['x-cg-pro-api-key'] = env.COINGECKO_API_KEY;
    } else {
      this.base = 'https://api.coingecko.com/api/v3/onchain';
      if (env.COINGECKO_DEMO_KEY) this.headers['x-cg-demo-api-key'] = env.COINGECKO_DEMO_KEY;
    }
  }

  // https://docs.coingecko.com/demo/reference/onchain-simple-price
  price(mint: string): Promise<Result<string>> {
    return this.get('price', '/simple/networks/solana/token_price/' + encodeURIComponent(mint), (body) => {
      const price = quantity(object(attributes(body).token_prices)[mint]);
      if (price === undefined) throw new Error('No USD price for mint');
      return price;
    });
  }

  // https://docs.coingecko.com/demo/reference/token-data-contract-address
  token(mint: string): Promise<Result<TokenInfo>> {
    return this.get('token', '/networks/solana/tokens/' + encodeURIComponent(mint), (body) => {
      const fields = attributes(body);
      // total_supply is denominated in base units and may include a ".0" suffix.
      const supply = typeof fields.total_supply === 'string'
        ? /^(\d+)(?:\.0+)?$/.exec(fields.total_supply)?.[1]
        : undefined;
      return {
        supply,
        liquidity: quantity(fields.total_reserve_in_usd),
        marketCap: quantity(fields.market_cap_usd),
      };
    });
  }

  // https://docs.coingecko.com/reference/token-info-contract-address
  info(mint: string): Promise<Result<TokenChecks>> {
    return this.get('info', '/networks/solana/tokens/' + encodeURIComponent(mint) + '/info', (body) => {
      const fields = attributes(body);
      const holders = optionalObject(fields.holders);
      const distribution = optionalObject(holders?.distribution_percentage);
      return {
        mintAuthority: authority(fields.mint_authority),
        freezeAuthority: authority(fields.freeze_authority),
        topTen: percentage(distribution?.top_10),
        holdersUpdatedAt: typeof holders?.last_updated === 'string' ? holders.last_updated : undefined,
      };
    });
  }

  // https://docs.coingecko.com/demo/reference/top-pools-contract-address
  pools(mint: string): Promise<Result<Pool[]>> {
    return this.get('pools', '/networks/solana/tokens/' + encodeURIComponent(mint) + '/pools', (body) => {
      const data = object(body).data;
      if (!Array.isArray(data)) throw new Error('Expected a pool list');
      return data.map((pool: unknown) => ({ liquidity: quantity(object(object(pool).attributes).reserve_in_usd) }));
    });
  }

  private async get<T>(key: string, path: string, parse: (body: unknown) => T): Promise<Result<T>> {
    const endpoint = this.base + path;
    const entry = this.replay
      ? this.store.get(key)
      : recordResponse(
        { source: this.base === terminalBase ? 'geckoterminal' : 'coingecko', endpoint, params: {} },
        await fetchBody(endpoint, { headers: this.headers }, true),
      );
    const terminal = entry.receipt.endpoint === terminalBase + path;
    const coinGecko = ['https://api.coingecko.com/api/v3/onchain',
      'https://pro-api.coingecko.com/api/v3/onchain'].some((base) => entry.receipt.endpoint === base + path);
    // Older GeckoTerminal recordings used the CoinGecko source tag.
    const validSource = terminal
      ? entry.receipt.source === 'geckoterminal' || entry.receipt.source === 'coingecko'
      : coinGecko && entry.receipt.source === 'coingecko';
    if (!validSource || JSON.stringify(entry.receipt.params) !== '{}') {
      throw new Error('Recorded market request does not match');
    }
    const data = parse(JSON.parse(entry.body));
    if (!this.replay) this.store.put(key, entry);
    return { data, receipt: entry.receipt };
  }
}

function attributes(body: unknown): Record<string, unknown> {
  return object(object(object(body).data).attributes);
}

function quantity(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const amount = parseDecimal(value);
  return amount && amount.coefficient >= 0n ? value : undefined;
}
function percentage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const amount = parseDecimal(value);
  if (!amount || amount.coefficient < 0n) return undefined;
  const scale = Math.max(0, amount.scale);
  return atScale(amount, scale) <= 100n * 10n ** BigInt(scale) ? value : undefined;
}

function optionalObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? object(value) : undefined;
}

function authority(value: unknown): Authority | undefined {
  return value === 'yes' || value === 'no' ? value : undefined;
}
