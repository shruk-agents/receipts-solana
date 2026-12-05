export type Decimal = { coefficient: bigint; scale: number };

export function parseDecimal(value: string): Decimal | undefined {
  const match = /^([+-]?)(\d*)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match) return undefined;

  const [, sign, whole = '', fraction = '', exponent = '0'] = match;
  const digits = whole + fraction;
  const scale = fraction.length - Number(exponent);
  if (!digits || digits.length > 512 || !Number.isInteger(scale) || Math.abs(scale) > 512) return undefined;
  return { coefficient: BigInt(sign + digits), scale };
}

export function atScale(value: Decimal, scale: number): bigint {
  const delta = scale - value.scale;
  if (delta >= 0) return value.coefficient * 10n ** BigInt(delta);
  const divisor = 10n ** BigInt(-delta);
  const magnitude = value.coefficient < 0n ? -value.coefficient : value.coefficient;
  const rounded = (magnitude + divisor / 2n) / divisor;
  return value.coefficient < 0n ? -rounded : rounded;
}

export function formatDecimal(coefficient: bigint, scale: number): string {
  const negative = coefficient < 0n;
  const raw = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, '0');
  const fraction = scale === 0 ? '' : raw.slice(-scale).replace(/0+$/, '');
  const integer = scale === 0 ? raw : raw.slice(0, -scale);
  return (negative ? '-' : '') + integer + (fraction ? '.' + fraction : '');
}
