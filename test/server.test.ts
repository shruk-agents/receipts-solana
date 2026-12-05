import { afterAll, beforeAll, expect, it } from 'vitest';
import { serve } from '../src/server.js';

const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
let base: string;
let close: () => Promise<void>;
beforeAll(async () => ({ url: base, close } = await serve(0)));
afterAll(() => close());

const post = async (path: string, body: unknown) => {
  const response = await fetch(base + path.slice(1), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
};

it('serves the viewer page and its assets', async () => {
  const page = await fetch(base);
  expect(page.headers.get('content-type')).toContain('text/html');
  expect(await page.text()).toContain('<title>Receipts viewer</title>');
  expect((await fetch(base + 'app.js')).status).toBe(200);
  expect((await fetch(base + '../package.json')).status).toBe(404);
});

it('keeps the empty report hidden until a memo loads', async () => {
  // .grid sets display, which overrides the hidden attribute unless the stylesheet restores it.
  expect(await (await fetch(base)).text()).toMatch(/<div class="grid" id="report" hidden>/);
  expect(await (await fetch(base + 'style.css')).text()).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

it('investigates offline, verifies, and rejects a planted number and a changed byte', async () => {
  const { status, data: snapshot } = await post('/api/investigate', { mint, mode: 'replay' });
  expect(status).toBe(200);
  expect((await post('/api/verify', { snapshot })).data).toMatchObject({ ok: true, receipts: 4, facts: 10 });

  const planted = await post('/api/ground', { snapshot, narrative: 'Market cap is $999,999,999,999.' });
  expect(planted.data).toMatchObject({ ok: false, unmatched: [{ text: '$999,999,999,999' }] });
  const grounded = await post('/api/ground', { snapshot, narrative: 'Market cap is $570,316,893.09.' });
  expect(grounded.data).toEqual({ ok: true, unmatched: [] });

  const tampered = structuredClone(snapshot);
  tampered.responses.price.body = tampered.responses.price.body.replace('0.17', '0.18');
  expect((await post('/api/verify', { snapshot: tampered })).data).toMatchObject({ ok: false });

  expect((await post('/api/diff', { before: snapshot, after: snapshot })).data).toEqual({ ok: true, changes: [] });
});

it('reports a mint with no snapshot and a malformed mint', async () => {
  expect((await post('/api/investigate', { mint: 'So11111111111111111111111111111111111111112', mode: 'replay' })).status).toBe(404);
  expect((await post('/api/investigate', { mint: 'not-a-mint', mode: 'replay' })).status).toBe(400);
});
