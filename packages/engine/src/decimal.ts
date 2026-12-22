/**
 * Exact fixed-point decimal arithmetic on bigint. Money never touches floating point.
 *
 * A `Dec` is an integer `units` together with a `scale`: the value is units / 10^scale.
 */
export interface Dec {
  readonly units: bigint;
  readonly scale: number;
}

export type Rounding = 'down' | 'up' | 'half-up';

const DECIMAL_RE = /^-?(\d+)(\.(\d+))?$/;

export function pow10(n: number): bigint {
  if (n < 0 || !Number.isInteger(n)) throw new RangeError(`invalid scale ${n}`);
  return 10n ** BigInt(n);
}

/** Parse a decimal string. Throws on anything that is not a plain decimal number. */
export function dec(value: string | bigint | number): Dec {
  if (typeof value === 'bigint') return { units: value, scale: 0 };
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value))
      throw new TypeError('only safe integers may be passed as numbers');
    return { units: BigInt(value), scale: 0 };
  }
  const s = value.trim();
  const m = DECIMAL_RE.exec(s);
  if (!m) throw new SyntaxError(`not a decimal number: "${value}"`);
  const negative = s.startsWith('-');
  const intPart = m[1] ?? '0';
  const frac = m[3] ?? '';
  const units = BigInt(intPart + frac) * (negative ? -1n : 1n);
  return { units, scale: frac.length };
}

export function isDecimalString(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL_RE.test(value.trim());
}

/** Number of digits after the decimal point in a decimal string. */
export function decimalPlaces(value: string): number {
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) throw new SyntaxError(`not a decimal number: "${value}"`);
  return (m[3] ?? '').length;
}

function divRound(n: bigint, d: bigint, rounding: Rounding): bigint {
  if (d === 0n) throw new RangeError('division by zero');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const q = n / d; // truncates toward zero
  const r = n % d;
  if (r === 0n) return q;
  const positive = n > 0n;
  switch (rounding) {
    case 'down':
      return positive ? q : q - 1n; // floor
    case 'up':
      return positive ? q + 1n : q; // ceiling
    case 'half-up': {
      const twice = (r < 0n ? -r : r) * 2n;
      if (twice >= d) return positive ? q + 1n : q - 1n;
      return q;
    }
  }
}

/** Change the scale of a decimal, rounding as requested when digits are dropped. */
export function rescale(a: Dec, scale: number, rounding: Rounding = 'half-up'): Dec {
  if (scale === a.scale) return a;
  if (scale > a.scale) return { units: a.units * pow10(scale - a.scale), scale };
  return { units: divRound(a.units, pow10(a.scale - scale), rounding), scale };
}

function align(a: Dec, b: Dec): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  return [rescale(a, scale).units, rescale(b, scale).units, scale];
}

export function add(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return { units: x + y, scale };
}

export function sub(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return { units: x - y, scale };
}

/** Exact product. */
export function mul(a: Dec, b: Dec): Dec {
  return { units: a.units * b.units, scale: a.scale + b.scale };
}

/** a / b, rounded to `scale` digits. */
export function div(a: Dec, b: Dec, scale: number, rounding: Rounding = 'half-up'): Dec {
  if (b.units === 0n) throw new RangeError('division by zero');
  // a/b = (a.units/10^as) / (b.units/10^bs) ; result.units = a/b * 10^scale
  const n = a.units * pow10(scale + b.scale);
  const d = b.units * pow10(a.scale);
  return { units: divRound(n, d, rounding), scale };
}

export function cmp(a: Dec, b: Dec): -1 | 0 | 1 {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function isZero(a: Dec): boolean {
  return a.units === 0n;
}

export function isNegative(a: Dec): boolean {
  return a.units < 0n;
}

export function min(a: Dec, b: Dec): Dec {
  return cmp(a, b) <= 0 ? a : b;
}

/**
 * Format a decimal. With `fixed`, always prints exactly that many decimal places;
 * otherwise trailing zeros are trimmed.
 */
export function format(a: Dec, fixed?: number): string {
  const v = fixed === undefined ? a : rescale(a, fixed);
  const negative = v.units < 0n;
  const abs = (negative ? -v.units : v.units).toString().padStart(v.scale + 1, '0');
  let intPart = abs.slice(0, abs.length - v.scale);
  let frac = v.scale > 0 ? abs.slice(abs.length - v.scale) : '';
  if (fixed === undefined) frac = frac.replace(/0+$/, '');
  if (intPart === '') intPart = '0';
  const body = frac.length > 0 ? `${intPart}.${frac}` : intPart;
  return negative && v.units !== 0n ? `-${body}` : body;
}

/** Convert a decimal string to Stellar stroops-style integer units (default 7 decimals). */
export function toUnits(value: string, decimals = 7): bigint {
  const d = dec(value);
  if (d.scale > decimals)
    throw new RangeError(`"${value}" has more than ${decimals} decimal places`);
  return rescale(d, decimals).units;
}

/** Convert integer units (default 7 decimals) to a trimmed decimal string. */
export function fromUnits(units: bigint, decimals = 7): string {
  return format({ units, scale: decimals });
}
