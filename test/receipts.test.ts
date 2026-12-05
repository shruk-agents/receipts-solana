import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ReceiptStore, recordResponse } from '../src/receipts.js';

let temporary: string | undefined;
afterEach(async () => {
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

const request = { source: 'coingecko', endpoint: 'https://example.test/price', params: {} } as const;

it('hashes the unparsed body byte for byte', () => {
  const { receipt } = recordResponse(request, 'abc');
  expect(receipt.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect(recordResponse(request, 'abc\n').receipt.sha256).not.toBe(receipt.sha256);
  expect(receipt).toMatchObject(request);
  expect(new Date(receipt.fetchedAt).toISOString()).toBe(receipt.fetchedAt);
});

it('round trips raw text and detects a changed body or metadata', async () => {
  temporary = await mkdtemp(join(tmpdir(), 'receipts-'));
  const path = join(temporary, 'responses.json');
  const entry = recordResponse(request, '{ "price" : "42 €" }\r\n');
  const store = new ReceiptStore();
  store.put('price', entry);
  await store.save(path);

  const loaded = await ReceiptStore.load(path);
  expect(loaded.get('price')).toEqual(entry);
  expect(() => loaded.get('missing')).toThrow('No recorded response');

  const original = await readFile(path, 'utf8');
  await writeFile(path, original.replace('42 €', '43 €'));
  await expect(ReceiptStore.load(path)).rejects.toThrow('Invalid receipt or response hash for price');
  await writeFile(path, original.replace('/price', '/other'));
  await expect(ReceiptStore.load(path)).rejects.toThrow('Invalid receipt or response hash for price');
});
