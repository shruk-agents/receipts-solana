import { atScale, parseDecimal, type Decimal } from './decimal.js';
import type { Fact } from './memo.js';

const literal = /([+\-−]?)(\$|\bUSD[ \t]+)?([+\-−]?)(\d+(?:,\d+)*(?:\.\d+)?|\.\d+)([eE][+\-−]?\d+)?([KMBT](?!\p{L}))?([ \t\u00a0\u202f]*(?:%|USD\b|tokens?\b|pools?\b|base units\b|decimal places\b))?|\p{N}/gu;
const magnitudes: Record<string, number> = { K: 3, M: 6, B: 9, T: 12 };

type Grounding = { ok: boolean; unmatched: { text: string; index: number }[] };

export function checkGrounding(narrative: string, facts: readonly Fact[]): Grounding {
  const candidates = facts.flatMap((fact) => {
    const number = fact.receiptId.trim() && parseDecimal(String(fact.value));
    return number ? [{ number, unit: fact.unit }] : [];
  });
  const unmatched: Grounding['unmatched'] = [];

  for (const match of narrative.matchAll(literal)) {
    const [text, sign = '', currency = '', innerSign = '', digits, exponent = '', magnitude, suffix] = match;
    const remaining = narrative.slice(match.index + text.length);
    const unsupportedTail = /^[\p{L}\p{N}_]|^\.\d|^[ \u00a0\u202f]\d{3}(?!\d)/u.test(remaining);
    let unit = suffix?.trim();
    if (unit === 'token' || unit === 'pool') unit += 's';
    const valid =
      digits !== undefined && !unsupportedTail &&
      (!digits.includes(',') || /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(digits)) &&
      !(sign && innerSign) &&
      !(currency && unit && unit !== 'USD') &&
      !(magnitude && (exponent || unit === '%'));
    const number = valid
      ? parseDecimal((sign + innerSign + digits.replaceAll(',', '') + exponent).replaceAll('−', '-'))
      : undefined;
    if (currency) unit = 'USD';

    const shown = number && { ...number, scale: number.scale - (magnitudes[magnitude ?? ''] ?? 0) };
    const significantDigits = digits?.replace(/[,.]/g, '').replace(/^0+/, '').length ?? 0;
    if (!shown || !candidates.some((candidate) =>
      (!unit || unit === candidate.unit) && matches(shown, candidate.number, significantDigits),
    )) {
      unmatched.push({ text, index: match.index });
    }
  }
  return { ok: unmatched.length === 0, unmatched };
}

function matches(shown: Decimal, fact: Decimal, significantDigits: number): boolean {
  const scale = Math.max(shown.scale, fact.scale);
  if (atScale(shown, scale) === atScale(fact, scale)) return true;
  // Keep at least two significant digits and never round a nonzero fact to zero.
  return shown.coefficient !== 0n && significantDigits >= 2 &&
    shown.coefficient === atScale(fact, shown.scale);
}
