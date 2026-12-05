import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export interface Receipt {
  id: string;
  source: 'coingecko' | 'geckoterminal' | 'solana-rpc';
  endpoint: string;
  params: Record<string, string> | readonly unknown[];
  fetchedAt: string;
  sha256: string;
}

export type Result<T> = { data: T; receipt: Receipt };
export type RequestDetails = Pick<Receipt, 'source' | 'endpoint' | 'params'>;
export interface RecordedResponse {
  receipt: Receipt;
  body: string;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function recordResponse(request: RequestDetails, body: string): RecordedResponse {
  const details = { ...request, fetchedAt: new Date().toISOString(), sha256: digest(body) };
  return { body, receipt: { ...details, id: receiptId(details) } };
}

function receiptId({ source, endpoint, params, fetchedAt, sha256 }: Omit<Receipt, 'id'>): string {
  return 'r-' + digest(JSON.stringify([source, endpoint, params, fetchedAt, sha256]));
}

export class ReceiptStore {
  private readonly entries = new Map<string, RecordedResponse>();

  put(key: string, entry: RecordedResponse): void {
    this.entries.set(key, entry);
  }

  get(key: string): RecordedResponse {
    const entry = this.entries.get(key);
    if (!entry) throw new Error('No recorded response');
    return entry;
  }

  async save(path: string): Promise<void> {
    const directory = dirname(path);
    await mkdir(directory, { recursive: true });
    const temp = join(directory, '.' + basename(path) + '.' + randomUUID());
    try {
      await writeFile(temp, JSON.stringify(this.snapshot(), null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600,
      });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  }

  snapshot(): Record<string, RecordedResponse> {
    return Object.fromEntries(this.entries);
  }

  static async load(path: string): Promise<ReceiptStore> {
    return ReceiptStore.fromSnapshot(JSON.parse(await readFile(path, 'utf8')));
  }

  static fromSnapshot(entries: unknown): ReceiptStore {
    const store = new ReceiptStore();
    for (const [key, value] of Object.entries(object(entries))) {
      const { body, receipt: metadata } = object(value);
      const receipt = object(metadata);
      if (
        typeof body !== 'string' ||
        (receipt.source !== 'coingecko' && receipt.source !== 'geckoterminal' && receipt.source !== 'solana-rpc') ||
        typeof receipt.endpoint !== 'string' ||
        typeof receipt.fetchedAt !== 'string' ||
        !Number.isFinite(Date.parse(receipt.fetchedAt)) ||
        typeof receipt.params !== 'object' || receipt.params === null ||
        receipt.sha256 !== digest(body) ||
        receipt.id !== receiptId(receipt as unknown as Receipt)
      ) {
        throw new Error('Invalid receipt or response hash for ' + key);
      }
      store.put(key, { body, receipt: receipt as unknown as Receipt });
    }
    return store;
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a JSON object');
  }
  return value as Record<string, unknown>;
}
