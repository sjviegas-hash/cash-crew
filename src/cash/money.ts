/** Money is always an integer number of pence. Never use floats for amounts. */
export type Pence = number;

export function isPence(value: unknown): value is Pence {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Fixture helper: whole pounds to pence. */
export function gbp(pounds: number): Pence {
  const pence = pounds * 100;
  if (!Number.isSafeInteger(pence)) throw new Error(`Not a whole number of pence: £${pounds}`);
  return pence;
}

export function sumPence(values: readonly Pence[]): Pence {
  return values.reduce((total, value) => total + value, 0);
}

/** Round up to the next multiple of `step` (e.g. £100 asks). */
export function roundUpTo(amount: Pence, step: Pence): Pence {
  if (amount <= 0) return 0;
  return Math.ceil(amount / step) * step;
}

/** Percentage in basis points (1500 = 15%), rounded to the nearest penny. */
export function applyBps(amount: Pence, bps: number): Pence {
  return Math.round((amount * bps) / 10_000);
}

const MINUS = "\u2212";

/** £10,000 · −£1,000 · £1,287.50 — deterministic on server and client. */
export function formatGBP(amount: Pence, options: { signed?: boolean } = {}): string {
  const abs = Math.abs(amount);
  const pounds = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const pennies = abs % 100;
  const body = pennies ? `${pounds}.${String(pennies).padStart(2, "0")}` : pounds;
  const sign = amount < 0 ? MINUS : options.signed && amount > 0 ? "+" : "";
  return `${sign}£${body}`;
}
