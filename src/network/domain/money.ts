/** GBP amounts are integer pence everywhere in the Network feature. */
export type Pence = number;

export function isPence(value: unknown): value is Pence {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function gbp(pounds: number): Pence {
  const pence = Math.round(pounds * 100);
  if (Math.abs(pence - pounds * 100) > 1e-6) throw new Error(`Not a whole number of pence: £${pounds}`);
  return pence;
}

const MINUS = "\u2212";

/** £1,800 · £1,287.50 · −£1,000 (same output on server and client). */
export function formatGBP(amount: Pence, options: { signed?: boolean; pence?: boolean } = {}): string {
  const abs = Math.abs(amount);
  const pounds = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const pennies = abs % 100;
  const body = pennies || options.pence ? `${pounds}.${String(pennies).padStart(2, "0")}` : pounds;
  const sign = amount < 0 ? MINUS : options.signed && amount > 0 ? "+" : "";
  return `${sign}£${body}`;
}

/** £1.20/kg */
export function formatPerKg(pencePerKg: Pence): string {
  return `${formatGBP(pencePerKg, { pence: true })}/kg`;
}

export function multiplyPence(quantity: number, unitPence: Pence): Pence {
  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error(`Quantity must be a whole, non-negative number: ${quantity}`);
  return quantity * unitPence;
}
