import { describe, expect, it } from 'vitest';
import { checkGrounding } from '../src/grounding.js';
import type { Fact } from '../src/memo.js';

const facts: Fact[] = [
  { label: 'Price', value: '0.00012789', unit: 'USD', receiptId: 'receipt-price' },
  { label: 'Reserve', value: '1234567.895', unit: 'USD', receiptId: 'receipt-reserve' },
  { label: 'Concentration', value: '61.234', unit: '%', receiptId: 'receipt-holders' },
  { label: 'Supply', value: '12345678901234567891', unit: 'tokens', receiptId: 'receipt-supply' },
  { label: 'Change', value: '-4.125', unit: '%', receiptId: 'receipt-change' },
  { label: 'Decimals', value: 6, unit: 'decimal places', receiptId: 'receipt-mint' },
  { label: 'Unbacked', value: 14, unit: 'pools', receiptId: '' },
];

describe('numeric grounding', () => {
  it.each([
    'Price was $0.00012789 and liquidity was $1,234,567.895.',
    'The price was 1.2789e-4 USD, a rounded $0.000128.',
    'Liquidity was about $1.23M or USD 1,234,567.90.',
    'The top accounts held 61.23%. Change was −4.13%.',
    'Supply was 12,345,678,901,234,567,891 tokens with 6 decimal places.',
    'Authorities are disabled.',
  ])('accepts %s', (text) => {
    expect(checkGrounding(text, facts)).toEqual({ ok: true, unmatched: [] });
  });

  it.each([
    'The token is worth $0.00012780.',
    'Liquidity was $1.24M.',
    'The share was 61.24%.',
    'The share was $61.234.',
    'The price was 0.00012789% of supply.',
    'Supply was 12345678901234567890 tokens.',
    'Price was $0.',
    'The share was 6e1%.',
    'There are 14 pools.',
    'It had 6 tokens.',
    'The share was 4.13%.',
    'The data was 6M.',
    'The data was 6MM.',
    'USD 6.',
    'The decimals were 6th.',
    'Price was $1,23,4.',
    'The number was 6.6.61.',
    'The date was 2026-12-05.',
    'The number was ６.',
  ])('rejects %s', (text) => {
    expect(checkGrounding(text, facts).ok).toBe(false);
  });

  it('reports every unmatched literal and where it appeared', () => {
    expect(checkGrounding('6 decimals, $7.50, and 99%.', facts)).toEqual({
      ok: false,
      unmatched: [{ text: '$7.50', index: 12 }, { text: '99%', index: 23 }],
    });
  });

  it('accepts signed decimals and handles rounding without binary loss', () => {
    const decimals: Fact[] = [
      { label: 'Reserve', value: '1.005', unit: 'USD', receiptId: 'r-a' },
      { label: 'Change', value: '-0.5', unit: '%', receiptId: 'r-b' },
    ];
    expect(checkGrounding('Reserve $1.01, change −.5%.', decimals).ok).toBe(true);
    expect(checkGrounding('Reserve $1.00, change .5%.', decimals).ok).toBe(false);
  });
});
