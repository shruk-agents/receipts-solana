import type { CoinGecko } from './data/coingecko.js';
import type { Solana } from './data/solana.js';
import { atScale, formatDecimal, parseDecimal } from './decimal.js';
import type { Receipt, Result } from './receipts.js';

export interface Fact {
  label: string;
  value: string | number;
  unit: string;
  receiptId: string;
}

type Data<T extends (...args: never[]) => Promise<Result<unknown>>> = Awaited<ReturnType<T>>;
export interface MemoInputs {
  price?: Data<CoinGecko['price']>;
  token?: Data<CoinGecko['token']>;
  info?: Data<CoinGecko['info']>;
  pools?: Data<CoinGecko['pools']>;
  mint?: Data<Solana['mint']>;
  largest?: Data<Solana['largestAccounts']>;
}

interface Risk {
  message: string;
  receiptIds: string[];
}

interface CrossCheck {
  label: string;
  status: 'within tolerance' | 'agree' | 'differ' | 'not checked';
  detail?: string;
  receiptIds: string[];
}

const accountLimit = 10;
const concentrationLimit = 50n;
const liquidityLimit = '100000';
const concentrationLabel = 'Top ten token-account share of supply';

function lessThan(left: string, right: string): boolean {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (!a || !b) return false;
  const scale = Math.max(a.scale, b.scale);
  return atScale(a, scale) < atScale(b, scale);
}

export function buildMemo(inputs: MemoInputs) {
  const { price, token, info, pools, mint, largest } = inputs;
  const facts: Fact[] = [];
  const risks: Risk[] = [];
  const gaps: string[] = [];
  const crossChecks: CrossCheck[] = [];
  const compare = (label: string, status: CrossCheck['status'], receipts: Receipt[], detail?: string) => {
    crossChecks.push({ label, status, detail, receiptIds: receipts.map(({ id }) => id) });
  };
  const add = (receipt: Receipt, label: string, value: string | number, unit = '') => {
    facts.push({ label, value, unit, receiptId: receipt.id });
  };
  const flag = (message: string, ...receipts: Receipt[]) => {
    risks.push({ message, receiptIds: receipts.map(({ id }) => id) });
  };

  if (price) add(price.receipt, 'Token price', price.data, 'USD');
  if (pools) {
    add(pools.receipt, 'Pools on the returned page', pools.data.length, 'pools');
    let largestReserve: string | undefined;
    for (const { liquidity } of pools.data) {
      if (liquidity !== undefined && (largestReserve === undefined || lessThan(largestReserve, liquidity))) {
        largestReserve = liquidity;
      }
    }
    if (largestReserve !== undefined) add(pools.receipt, 'Largest pool reserve on the returned page', largestReserve, 'USD');
  }
  if (token?.data.marketCap !== undefined) add(token.receipt, 'Market cap', token.data.marketCap, 'USD');
  if (token?.data.liquidity !== undefined) {
    add(token.receipt, 'Token liquidity across pools', token.data.liquidity, 'USD');
    if (lessThan(token.data.liquidity, liquidityLimit)) flag('Token liquidity is low.', token.receipt);
  } else {
    gaps.push('Liquidity check unavailable.');
  }

  if (mint) {
    const { decimals, freezeAuthority, mintAuthority, supply } = mint.data;
    add(mint.receipt, 'Mint decimals', decimals, 'decimal places');
    add(mint.receipt, 'Onchain supply', formatDecimal(BigInt(supply), decimals), 'tokens');
    add(mint.receipt, 'Mint authority', mintAuthority ?? 'None');
    add(mint.receipt, 'Freeze authority', freezeAuthority ?? 'None');
    if (mintAuthority !== null) flag('Mint authority can issue more tokens.', mint.receipt);
    if (freezeAuthority !== null) flag('Freeze authority can freeze token accounts.', mint.receipt);
  } else {
    gaps.push('Mint and freeze authority checks unavailable.');
  }

  if (token?.data.supply !== undefined) {
    add(token.receipt, marketSource(token.receipt) + ' supply', token.data.supply, 'base units');
  }
  if (mint && token?.data.supply !== undefined) {
    const rpcSupply = BigInt(mint.data.supply);
    const difference = BigInt(token.data.supply) - rpcSupply;
    const distance = difference < 0n ? -difference : difference;
    // One basis point relative to RPC supply. A zero supply requires an exact match.
    const differs = distance * 10_000n > rpcSupply;
    compare('Supply', differs ? 'differ' : 'within tolerance', [token.receipt, mint.receipt],
      'Tolerance is one basis point of the Solana RPC supply.');
    if (differs) flag(marketSource(token.receipt) + ' and Solana RPC supply differ beyond tolerance.',
      token.receipt, mint.receipt);
  } else {
    compare('Supply', 'not checked', []);
  }

  for (const [field, label] of [['mintAuthority', 'Mint authority'], ['freezeAuthority', 'Freeze authority']] as const) {
    const reported = info?.data[field];
    if (info && reported !== undefined) add(info.receipt, marketSource(info.receipt) + ' ' + label.toLowerCase(), reported);
    if (mint && info && reported !== undefined) {
      const agrees = (mint.data[field] !== null) === (reported === 'yes');
      compare(label, agrees ? 'agree' : 'differ', [info.receipt, mint.receipt]);
      if (!agrees) flag(label + ' status differs between sources.', info.receipt, mint.receipt);
    } else {
      compare(label, 'not checked', []);
    }
  }

  let rpcConcentration: string | undefined;
  if (mint && largest && BigInt(mint.data.supply) > 0n) {
    const supply = BigInt(mint.data.supply);
    const held = largest.data.slice(0, accountLimit).reduce((sum, amount) => sum + BigInt(amount), 0n);
    if (held <= supply) {
      rpcConcentration = formatDecimal((held * 1_000_000n + supply / 2n) / supply, 4);
      add(largest.receipt, concentrationLabel, rpcConcentration, '%');
      if (held * 100n > supply * concentrationLimit) {
        flag('Supply is concentrated in the largest token accounts.', largest.receipt, mint.receipt);
      }
    } else {
      gaps.push('Concentration unavailable because the returned account balances exceed the recorded supply.');
    }
  } else {
    gaps.push('Concentration check unavailable.');
  }

  const topTen = info?.data.topTen;
  if (info && topTen !== undefined) {
    add(info.receipt, marketSource(info.receipt) + ' top ten holder share of supply', topTen, '%');
  }
  const holderLabel = 'Largest-holder concentration';
  if (info && topTen !== undefined && mint && largest && rpcConcentration !== undefined) {
    const updated = Date.parse(info.data.holdersUpdatedAt ?? '');
    const rpcTime = Date.parse(largest.receipt.fetchedAt);
    const mintTime = Date.parse(mint.receipt.fetchedAt);
    const receipts = [info.receipt, largest.receipt, mint.receipt];
    if (!Number.isFinite(updated) || Math.abs(rpcTime - updated) > 3_600_000 ||
        Math.abs(rpcTime - mintTime) > 3_600_000) {
      compare(holderLabel, 'not checked', receipts, 'Holder timestamps are missing or more than one hour apart.');
    } else {
      const indexed = parseDecimal(topTen)!;
      const rpc = parseDecimal(rpcConcentration)!;
      const scale = Math.max(indexed.scale, rpc.scale, 0);
      const difference = atScale(indexed, scale) - atScale(rpc, scale);
      const differs = (difference < 0n ? -difference : difference) > 10n ** BigInt(scale);
      compare(holderLabel, differs ? 'differ' : 'within tolerance', receipts,
        'Tolerance is one percentage point. RPC counts token accounts, while the index reports holders. Both figures can include pool balances.');
      if (differs) flag('Reported holder share differs from the largest token-account share.', ...receipts);
    }
  } else {
    compare(holderLabel, 'not checked', []);
  }

  const receipts = Object.values(inputs).map(({ receipt }) => receipt);
  return { facts, receipts, risks, gaps, crossChecks, attribution: attribution(receipts) };
}

export type Memo = ReturnType<typeof buildMemo>;

const cite = (id: string) => '[^' + id + ']';

function marketSource(receipt: Receipt): string {
  return receipt.endpoint.startsWith('https://api.geckoterminal.com/') ? 'GeckoTerminal' : 'CoinGecko';
}

function attribution(receipts: Receipt[]): string[] {
  const lines = new Set<string>();
  for (const receipt of receipts) {
    if (receipt.source === 'solana-rpc') lines.add('Direct on-chain reads via Solana RPC');
    else if (marketSource(receipt) === 'GeckoTerminal' || new URL(receipt.endpoint).pathname.startsWith('/api/v3/onchain/')) {
      const url = marketSource(receipt) === 'GeckoTerminal' ? 'https://www.geckoterminal.com' : 'https://www.coingecko.com/en/api';
      lines.add('[On-chain data provided by GeckoTerminal](' + url + ')');
    } else {
      lines.add('[Powered by CoinGecko API](https://www.coingecko.com/en/api)');
    }
  }
  return [...lines];
}

export function renderMemo(mint: string, { facts, receipts, risks, gaps, crossChecks, attribution }: Memo,
  unavailable: string[], replay = false, narrative?: string): string {
  const supplyReceipt = facts.find(({ label }) => label === 'Onchain supply')?.receiptId;
  const lines = ['# Due diligence memo', '', 'Solana mint `' + mint + '`', ''];
  if (replay) lines.push('Recorded snapshot.', '');
  lines.push('## Facts', '');
  for (const fact of facts) {
    const value = displayFact(fact);
    const reference = cite(fact.receiptId) +
      (fact.label === concentrationLabel && supplyReceipt ? cite(supplyReceipt) : '');
    lines.push('- ' + fact.label + ' | ' + value + ' ' + reference);
  }

  lines.push('', '## Solana RPC cross-check', '');
  for (const { label, status, detail, receiptIds } of crossChecks) {
    lines.push('- ' + label + ' | ' + status + (detail ? '. ' + detail : '') +
      (receiptIds.length ? ' ' + receiptIds.map(cite).join('') : ''));
  }
  if (narrative) lines.push('', '## Generated notes', '', ...narrative.split(/\r?\n/).map((line) => '> ' + line));
  lines.push('', '## Risk flags', '');
  lines.push(...(risks.length ? risks.map(({ message, receiptIds }) => '- ' + message + ' ' + receiptIds.map(cite).join('')) :
    ['None among the checks with available data.']));
  if (unavailable.length || gaps.length) {
    lines.push('', '## Data gaps', '', ...[...unavailable, ...gaps].map((gap) => '- ' + gap));
  }

  lines.push('', ...attribution);
  lines.push('', ...receipts.map(({ id, endpoint, params, fetchedAt, sha256 }) => {
    const requestParams = Array.isArray(params) ? ' with params `' + JSON.stringify(params) + '`' : '';
    return cite(id) + ': `' + endpoint + '`' + requestParams + ' at `' + fetchedAt + '` with SHA-256 `' + sha256 + '`.';
  }));
  return lines.join('\n');
}

export function displayFact({ value, unit }: Fact): string {
  if (unit === '%') return String(value) + '%';
  if (unit !== 'USD') return unit ? String(value) + ' ' + unit : String(value);

  const amount = parseDecimal(String(value));
  if (!amount || amount.coefficient === 0n) return '$' + value;
  const significantScale = amount.scale - amount.coefficient.toString().length + 6;
  const scale = Math.max(2, significantScale);
  const rounded = atScale(amount, scale);
  const [whole, fraction] = formatDecimal(rounded, scale).split('.');
  const formatted = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '');
  const prefix = atScale(amount, Math.max(amount.scale, scale)) === atScale(
    { coefficient: rounded, scale }, Math.max(amount.scale, scale),
  ) ? '' : '≈';
  return prefix + '$' + formatted;
}
