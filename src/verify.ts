import { isDeepStrictEqual } from 'node:util';
import { checkGrounding } from './grounding.js';
import { investigate } from './investigate.js';
import type { Memo } from './memo.js';
import { object, ReceiptStore, type RecordedResponse } from './receipts.js';

export async function verifySnapshot(snapshot: unknown): Promise<Memo> {
  const { version, mint, mode, failures: _failures, narrative, responses, ...memo } = object(snapshot);
  if (version !== 1 || typeof mint !== 'string' || (mode !== 'live' && mode !== 'replay')) {
    throw new Error('Invalid memo snapshot');
  }
  const store = ReceiptStore.fromSnapshot(responses);
  const { memo: rebuilt } = await investigate(mint, { replay: true, responses: store });
  if (!rebuilt.facts.length || rebuilt.receipts.length !== Object.keys(store.snapshot()).length) {
    throw new Error('Snapshot contains missing or unused evidence');
  }
  // Compare JSON representations because absent optional fields are omitted on disk.
  if (!isDeepStrictEqual(memo, JSON.parse(JSON.stringify(rebuilt)))) {
    throw new Error('Memo does not match its recorded responses');
  }
  if (narrative !== undefined &&
      (typeof narrative !== 'string' || !checkGrounding(narrative, rebuilt.facts).ok)) {
    throw new Error('Generated notes contain an unverified number');
  }
  return rebuilt;
}

export interface Snapshot extends Memo {
  version: 1;
  mint: string;
  mode: 'live' | 'replay';
  failures: { label: string; detail: string }[];
  narrative?: string;
  responses: Record<string, RecordedResponse>;
}

/** The JSON memo format written by `--json` and read by `verify`, `diff`, `watch`, and the viewer. */
export function makeSnapshot(
  mint: string,
  mode: 'live' | 'replay',
  { memo, failures, responses }: Awaited<ReturnType<typeof investigate>>,
  narrative?: string,
): Snapshot {
  return JSON.parse(JSON.stringify({ version: 1, mint, mode, ...memo, failures, narrative, responses }));
}
