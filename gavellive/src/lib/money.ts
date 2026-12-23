/**
 * Prices are compared in integer cents. NUMERIC(12,2) arrives from pg as a
 * string, and doing the arithmetic in floats rejects valid bids:
 * 1.10 + 2.20 === 3.3000000000000003, so a bid of 3.30 would be "too low".
 */
export function toCents(value: string | number): number {
  return Math.round(Number(value) * 100);
}

export function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Largest amount NUMERIC(12,2) can hold. */
export const MAX_CENTS = 999_999_999_999;
