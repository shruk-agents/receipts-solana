// Receipts viewer. Every value shown is read from a memo snapshot; nothing here invents numbers.
const $ = (id) => document.getElementById(id);
const state = { original: null, snapshot: null, examples: [] };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== undefined && child !== null) node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

async function api(path, payload) {
  const response = await fetch(path, payload === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    const failures = (data.failures || []).map((f) => f.label + ': ' + f.detail);
    throw new Error([data.error || 'HTTP ' + response.status, ...failures].join('\n'));
  }
  return data;
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Same formula as src/receipts.ts: the id commits to the request, the time, and the body hash.
async function receiptId({ source, endpoint, params, fetchedAt, sha256: hash }) {
  return 'r-' + await sha256(JSON.stringify([source, endpoint, params, fetchedAt, hash]));
}

function setStatus(kind, title, lines = []) {
  const box = $('status');
  box.className = 'status ' + kind;
  box.replaceChildren(el('strong', {}, title), lines.length ? el('ul', {}, lines.map((line) => el('li', {}, line))) : '');
}

function short(id) { return id.slice(0, 10) + '…'; }

// Exact decimal display, ported from parseDecimal/atScale/formatDecimal/displayFact in src/.
function parseDecimal(value) {
  const match = /^([+-]?)(\d*)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match) return undefined;
  const [, sign, whole = '', fraction = '', exponent = '0'] = match;
  const digits = whole + fraction;
  if (!digits) return undefined;
  return { coefficient: BigInt(sign + digits), scale: fraction.length - Number(exponent) };
}

function atScale(value, scale) {
  const delta = scale - value.scale;
  if (delta >= 0) return value.coefficient * 10n ** BigInt(delta);
  const divisor = 10n ** BigInt(-delta);
  const magnitude = value.coefficient < 0n ? -value.coefficient : value.coefficient;
  const rounded = (magnitude + divisor / 2n) / divisor;
  return value.coefficient < 0n ? -rounded : rounded;
}

function formatDecimal(coefficient, scale) {
  const negative = coefficient < 0n;
  const raw = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, '0');
  const fraction = scale === 0 ? '' : raw.slice(-scale).replace(/0+$/, '');
  const integer = scale === 0 ? raw : raw.slice(0, -scale);
  return (negative ? '-' : '') + integer + (fraction ? '.' + fraction : '');
}

function formatValue({ value, unit }) {
  if (unit === '%') return String(value) + '%';
  if (unit !== 'USD') return unit ? String(value) + ' ' + unit : String(value);
  const amount = parseDecimal(String(value));
  if (!amount || amount.coefficient === 0n) return '$' + value;
  const scale = Math.max(2, amount.scale - amount.coefficient.toString().length + 6);
  const rounded = atScale(amount, scale);
  const [whole, fraction] = formatDecimal(rounded, scale).split('.');
  const formatted = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '');
  const top = Math.max(amount.scale, scale);
  const exact = atScale(amount, top) === atScale({ coefficient: rounded, scale }, top);
  return (exact ? '' : '≈') + '$' + formatted;
}

function sourceName(receipt) {
  if (receipt.source === 'solana-rpc') return 'Solana RPC';
  return receipt.endpoint.startsWith('https://api.geckoterminal.com/') ? 'GeckoTerminal' : 'CoinGecko API';
}

const checkTone = { 'agree': 'ok', 'within tolerance': 'ok', 'differ': 'bad', 'not checked': '' };

function renderChecks(snapshot) {
  $('checks').replaceChildren(...snapshot.crossChecks.map((check) => el('div', { class: 'check', 'data-check': check.label },
    el('div', { class: 'label' }, check.label),
    el('span', { class: 'badge ' + (checkTone[check.status] ?? 'warn') }, check.status),
    check.detail ? el('div', { class: 'detail' }, check.detail) : '',
    check.receiptIds.length ? el('div', { class: 'detail' }, check.receiptIds.map((id) => receiptTag(id))) : '',
  )));
}

function receiptTag(id) {
  return el('button', { type: 'button', class: 'tag', title: id, onclick: () => focusReceipt(id) }, short(id));
}

function focusReceipt(id) {
  const node = document.querySelector('[data-receipt="' + CSS.escape(id) + '"]');
  if (!node) return;
  node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  node.classList.add('flash');
  setTimeout(() => node.classList.remove('flash'), 1600);
}

function renderFacts(snapshot) {
  $('facts').replaceChildren(...snapshot.facts.map((fact) => el('tr', {},
    el('td', {}, fact.label),
    el('td', { class: 'value' }, formatValue(fact)),
    el('td', { class: 'ref' }, receiptTag(fact.receiptId)),
  )));
  $('risks').replaceChildren(...(snapshot.risks.length
    ? snapshot.risks.map((risk) => el('li', {}, risk.message, ' ', risk.receiptIds.map(receiptTag)))
    : [el('li', { class: 'empty' }, 'None among the checks with available data.')]));
  const gaps = [...snapshot.failures.map((f) => f.label + ' unavailable (' + f.detail + ').'), ...snapshot.gaps];
  $('gaps').replaceChildren(...(gaps.length ? gaps.map((gap) => el('li', {}, gap)) : [el('li', { class: 'empty' }, 'None.')]));
}

async function renderReceipts(snapshot) {
  const items = [];
  const results = [];
  for (const [key, { body, receipt }] of Object.entries(snapshot.responses)) {
    const hash = await sha256(body);
    const id = await receiptId(receipt);
    const ok = hash === receipt.sha256 && id === receipt.id;
    results.push(ok);
    items.push(el('li', { class: 'receipt', 'data-receipt': receipt.id, 'data-key': key },
      el('div', { class: 'head' },
        el('span', { class: 'source' }, sourceName(receipt)),
        el('code', {}, receipt.id),
        el('span', { class: 'badge ' + (ok ? 'ok' : 'bad'), 'data-browser-hash': ok ? 'match' : 'mismatch' },
          ok ? 'Hash re-checked in browser' : 'Body does not match its hash'),
      ),
      el('dl', {},
        el('dt', {}, 'Endpoint'), el('dd', {}, el('code', {}, receipt.endpoint)),
        Array.isArray(receipt.params) ? [el('dt', {}, 'Params'), el('dd', {}, el('code', {}, JSON.stringify(receipt.params)))] : [],
        el('dt', {}, 'Fetched'), el('dd', {}, receipt.fetchedAt),
        el('dt', {}, 'SHA-256'), el('dd', {}, el('code', {}, receipt.sha256)),
        ok ? [] : [el('dt', {}, 'Browser'), el('dd', {}, el('code', {}, hash))],
      ),
    ));
  }
  $('receipts').replaceChildren(...items);
  return results.every(Boolean);
}

function renderAttribution(snapshot) {
  const lines = snapshot.attribution.map((line) => {
    const link = /^\[(.+)\]\((https:\/\/[^)]+)\)$/.exec(line);
    return link ? el('a', { href: link[2], target: '_blank', rel: 'noopener' }, link[1]) : el('span', {}, line);
  });
  $('attribution').replaceChildren(...lines);
}

async function show(snapshot, origin) {
  state.snapshot = snapshot;
  $('report').hidden = false;
  renderChecks(snapshot);
  renderFacts(snapshot);
  renderAttribution(snapshot);
  const browserOk = await renderReceipts(snapshot);
  const price = snapshot.facts.find((fact) => fact.unit === 'USD' && /market cap/i.test(fact.label)) ?? snapshot.facts[0];
  if (!$('notes').dataset.touched) $('notes').value = price ? price.label + ' is ' + formatValue(price).replace('≈', '') + '.' : '';
  $('notes-result').textContent = '';
  $('notes-marked').replaceChildren();
  setStatus('busy', 'Checking ' + origin + '…');
  $('receipts-result').textContent = '';
  const verdict = await api('/api/verify', { snapshot });
  // The status banner can be off-screen next to the tamper buttons, so repeat the verdict here.
  $('receipts-result').className = 'result ' + (verdict.ok && browserOk ? 'ok' : 'bad');
  $('receipts-result').textContent = verdict.ok && browserOk
    ? 'Verified: every hash and fact checks out.'
    : 'Rejected: this memo does not match its receipts.';
  const when = snapshot.receipts.map((r) => r.fetchedAt).sort()[0];
  const where = snapshot.mode === 'replay' ? 'Offline snapshot recorded ' + when : 'Live data fetched ' + when;
  if (verdict.ok && browserOk) {
    setStatus('ok', 'Verified. ' + verdict.receipts + ' response hashes and ' + verdict.facts + ' facts check out.', [
      where + '.',
      'This browser re-hashed every saved response body.',
      'The server rebuilt every fact, flag, and cross-check from those bodies and got the same memo.',
    ]);
  } else {
    setStatus('bad', 'Rejected. This memo does not match its receipts.', [
      browserOk ? 'Every body matches its hash in this browser.' : 'At least one response body does not match its SHA-256 hash.',
      verdict.ok ? 'The server rebuild matched.' : 'Server: ' + verdict.error,
    ]);
  }
}

function busy(on) {
  for (const id of ['go', 'check-notes', 'plant', 'tamper', 'reset', 'compare']) $(id).disabled = on;
}

async function guarded(task) {
  busy(true);
  try { await task(); } catch (error) { setStatus('bad', 'Something went wrong.', String(error.message).split('\n')); }
  finally { busy(false); }
}

$('run').addEventListener('submit', (event) => {
  event.preventDefault();
  const mint = $('mint').value.trim();
  const mode = new FormData($('run')).get('mode');
  guarded(async () => {
    setStatus('busy', mode === 'live' ? 'Fetching live data (this can take up to a minute)…' : 'Loading the offline snapshot…');
    const snapshot = await api('/api/investigate', { mint, mode });
    state.original = structuredClone(snapshot);
    await show(snapshot, mode === 'live' ? 'live data' : 'offline snapshot');
  });
});

$('file').addEventListener('change', () => {
  const [file] = $('file').files;
  if (!file) return;
  guarded(async () => {
    const snapshot = JSON.parse(await file.text());
    state.original = structuredClone(snapshot);
    $('mint').value = snapshot.mint ?? '';
    await show(snapshot, file.name);
  });
});

async function checkNotes() {
  const narrative = $('notes').value;
  const result = await api('/api/ground', { snapshot: state.snapshot, narrative });
  if (result.error) throw new Error(result.error);
  const out = $('notes-result');
  out.className = 'result ' + (result.ok ? 'ok' : 'bad');
  out.textContent = result.ok
    ? 'Accepted: every number matches a receipt-backed fact.'
    : 'Rejected: ' + result.unmatched.map((u) => u.text.trim()).join(', ') + ' has no receipt. The memo falls back to receipt-backed facts only.';
  const parts = [];
  let at = 0;
  for (const { text, index } of result.unmatched) {
    parts.push(narrative.slice(at, index), el('mark', { class: 'bad' }, text));
    at = index + text.length;
  }
  parts.push(narrative.slice(at));
  $('notes-marked').replaceChildren(...parts);
}

$('notes').addEventListener('input', () => { $('notes').dataset.touched = '1'; });
$('check-notes').addEventListener('click', () => guarded(checkNotes));
$('plant').addEventListener('click', () => guarded(async () => {
  $('notes').value = 'Market cap is $999,999,999,999.';
  $('notes').dataset.touched = '1';
  await checkNotes();
}));

$('tamper').addEventListener('click', () => guarded(async () => {
  if (!state.snapshot) return;
  const copy = structuredClone(state.snapshot);
  const [key, entry] = Object.entries(copy.responses)[0];
  // Swap a single digit in the first response body.
  entry.body = entry.body.replace(/\d/, (d) => String((Number(d) + 1) % 10));
  await show(copy, 'tampered memo (one byte changed in "' + key + '")');
}));
$('reset').addEventListener('click', () => guarded(async () => {
  if (state.original) await show(structuredClone(state.original), 'original memo');
}));

async function loadExamples() {
  const { examples } = await api('/api/examples');
  state.examples = examples;
  if (examples.length < 2) return;
  for (const id of ['before', 'after']) {
    $(id).replaceChildren(...examples.map((name) => el('option', { value: name }, name)));
  }
  $('before').value = examples.find((n) => /before/.test(n)) ?? examples[0];
  $('after').value = examples.find((n) => /after/.test(n)) ?? examples[1];
  $('changes-card').hidden = false;
}

$('compare').addEventListener('click', () => guarded(async () => {
  const [before, after] = await Promise.all([$('before').value, $('after').value]
    .map((name) => api('/api/examples/' + encodeURIComponent(name))));
  const result = await api('/api/diff', { before, after });
  const box = $('changes');
  if (!result.ok) {
    box.replaceChildren(el('p', { class: 'result bad' }, 'Rejected. Before: ' + result.before + '. After: ' + result.after + '.'));
    return;
  }
  if (!result.changes.length) {
    box.replaceChildren(el('p', { class: 'result ok' }, 'Both snapshots verified. Nothing changed.'));
    return;
  }
  box.replaceChildren(
    el('p', { class: 'result ok' }, 'Both snapshots verified. ' + result.changes.length + ' change' + (result.changes.length === 1 ? '' : 's') + '.'),
    ...result.changes.map((change) => el('div', { class: 'change' },
      el('div', {}, el('span', { class: 'badge' }, change.kind), ' ', change.label),
      el('div', { class: 'move' }, (change.before ?? '(absent)') + ' → ' + (change.after ?? '(absent)') +
        (change.percent === undefined ? '' : ' (' + (change.percent >= 0 ? '+' : '') + change.percent.toFixed(2) + '%)')),
      ...change.beforeEvidence.map((e) => el('div', { class: 'evidence' }, 'before ' + short(e.receiptId) + ' sha256 ' + e.sha256.slice(0, 16) + '… ' + e.fetchedAt)),
      ...change.afterEvidence.map((e) => el('div', { class: 'evidence' }, 'after  ' + short(e.receiptId) + ' sha256 ' + e.sha256.slice(0, 16) + '… ' + e.fetchedAt)),
    )),
  );
}));

loadExamples().catch(() => {});
