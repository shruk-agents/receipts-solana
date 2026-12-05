import { parseDecimal } from './decimal.js';
import { displayFact, type Memo } from './memo.js';
import type { Receipt } from './receipts.js';

/** The part of a receipt that proves where a value came from. */
export interface Evidence {
  receiptId: string;
  endpoint: string;
  fetchedAt: string;
  sha256: string;
}

export interface Change {
  kind: 'fact' | 'risk' | 'cross-check' | 'gap';
  label: string;
  before?: string;
  after?: string;
  /** Relative change in percent for numeric facts. */
  percent?: number;
  beforeEvidence: Evidence[];
  afterEvidence: Evidence[];
}

export interface DiffOptions {
  /** Numeric facts that move less than this many percent are not reported. */
  minChangePercent?: number;
}

/**
 * Lists what changed between two memos. Every change carries the receipts on both sides,
 * so each side can be re-checked against its saved response body.
 */
export function diffMemos(before: Memo, after: Memo, { minChangePercent = 0 }: DiffOptions = {}): Change[] {
  const evidence = (memo: Memo) => (ids: readonly string[]) => ids.flatMap((id) => {
    const receipt = memo.receipts.find((candidate) => candidate.id === id);
    return receipt ? [pick(receipt)] : [];
  });
  const was = evidence(before);
  const now = evidence(after);
  const changes: Change[] = [];

  const oldFacts = new Map(before.facts.map((fact) => [fact.label, fact]));
  const newFacts = new Map(after.facts.map((fact) => [fact.label, fact]));
  for (const label of union(oldFacts.keys(), newFacts.keys())) {
    const a = oldFacts.get(label);
    const b = newFacts.get(label);
    if (a && b && String(a.value) === String(b.value) && a.unit === b.unit) continue;
    const shownA = a && show(a.value, a.unit);
    const shownB = b && show(b.value, b.unit);
    const percent = a && b ? relative(String(a.value), String(b.value)) : undefined;
    if (percent !== undefined && Math.abs(percent) < minChangePercent) continue;
    changes.push({
      kind: 'fact', label, before: shownA, after: shownB, percent,
      beforeEvidence: was(a ? [a.receiptId] : []), afterEvidence: now(b ? [b.receiptId] : []),
    });
  }

  const oldRisks = new Map(before.risks.map((risk) => [risk.message, risk]));
  const newRisks = new Map(after.risks.map((risk) => [risk.message, risk]));
  for (const message of union(oldRisks.keys(), newRisks.keys())) {
    const a = oldRisks.get(message);
    const b = newRisks.get(message);
    if (a && b) continue;
    changes.push({
      kind: 'risk', label: message, before: a ? 'flagged' : 'not flagged', after: b ? 'flagged' : 'not flagged',
      beforeEvidence: was(a?.receiptIds ?? []), afterEvidence: now(b?.receiptIds ?? []),
    });
  }

  const oldChecks = new Map(before.crossChecks.map((check) => [check.label, check]));
  const newChecks = new Map(after.crossChecks.map((check) => [check.label, check]));
  for (const label of union(oldChecks.keys(), newChecks.keys())) {
    const a = oldChecks.get(label);
    const b = newChecks.get(label);
    if (a?.status === b?.status) continue;
    changes.push({
      kind: 'cross-check', label, before: a?.status, after: b?.status,
      beforeEvidence: was(a?.receiptIds ?? []), afterEvidence: now(b?.receiptIds ?? []),
    });
  }

  const oldGaps = new Set(before.gaps);
  const newGaps = new Set(after.gaps);
  for (const gap of union(oldGaps.values(), newGaps.values())) {
    if (oldGaps.has(gap) === newGaps.has(gap)) continue;
    changes.push({
      kind: 'gap', label: gap, before: oldGaps.has(gap) ? 'open' : 'closed', after: newGaps.has(gap) ? 'open' : 'closed',
      beforeEvidence: [], afterEvidence: [],
    });
  }
  return changes;
}

export function renderChanges(changes: readonly Change[]): string {
  const lines: string[] = [];
  const short = (value: string) => value.slice(0, 12);
  for (const change of changes) {
    const move = (change.before ?? '(absent)') + ' → ' + (change.after ?? '(absent)');
    const percent = change.percent === undefined ? '' : ' (' + (change.percent >= 0 ? '+' : '') + change.percent.toFixed(2) + '%)';
    lines.push('- [' + change.kind + '] ' + change.label + ': ' + move + percent);
    for (const [side, list] of [['before', change.beforeEvidence], ['after ', change.afterEvidence]] as const) {
      for (const item of list) {
        lines.push('    ' + side + ' ' + short(item.receiptId) + '… sha256 ' + short(item.sha256) + '… at ' + item.fetchedAt +
          ' ' + item.endpoint);
      }
    }
  }
  return lines.join('\n');
}

function pick({ id, endpoint, fetchedAt, sha256 }: Receipt): Evidence {
  return { receiptId: id, endpoint, fetchedAt, sha256 };
}

function show(value: string | number, unit: string): string {
  return displayFact({ value, unit, label: '', receiptId: '' });
}

function relative(a: string, b: string): number | undefined {
  if (!parseDecimal(a) || !parseDecimal(b)) return undefined;
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x === 0) return undefined;
  return ((y - x) / Math.abs(x)) * 100;
}

function union<T>(a: Iterable<T>, b: Iterable<T>): T[] {
  return [...new Set([...a, ...b])];
}
