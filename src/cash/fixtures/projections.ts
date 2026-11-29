import { gbp } from "../money";
import type { ISODate } from "../time";
import type { Projection } from "../types";

/**
 * FICTIONAL DEMO DATA. Recurring flows after the books end (Fri 11 Dec), so the forecast can run 28 days
 * to Thu 31 Dec. They repeat patterns already in the books: weekly payroll, Paystream card settlements,
 * Vale Fresh and Cotswold Dairy bills, Jericho Deli's fortnightly invoice, Oxford Community Kitchen's
 * monthly invoice, plus the Christmas hamper orders the hamper boxes and van hire were bought for.
 * Bank holidays (Fri 25 and Mon 28 Dec) move payouts and payments to the nearest working day.
 *
 * Closes (no negotiated moves): Mon 14 £3,200 · Fri 18 £4,300 · Mon 21 £3,100 (lowest after week 1)
 * · Thu 24 £6,150 · Tue 29 £3,950 · Thu 31 £4,200. Tuesday 8 Dec stays the only day below the buffer.
 */
export const FORECAST_THROUGH: ISODate = "2026-12-31";

const p = (id: string, date: ISODate, direction: Projection["direction"], pounds: number, counterparty: string, description: string, project: string): Projection => ({
  id,
  date,
  direction,
  amountMinor: gbp(pounds),
  counterparty,
  description,
  project,
});

const CARDS = "Paystream card settlements";
const PAYROLL = "Staff payroll";
const VALE = "Vale Fresh Produce";
const DAIRY = "Cotswold Dairy";
const HAMPERS = "Christmas hamper orders";

export const DECEMBER_PROJECTIONS: Projection[] = [
  p("P-CARD-1214", "2026-12-14", "in", 4_200, CARDS, "Weekend takings Fri 11 to Sun 13 Dec", "Shop"),
  p("P-PAY-1214", "2026-12-14", "out", 6_000, PAYROLL, "Weekly payroll", "Company"),
  p("P-HAMPER-1216", "2026-12-16", "in", 4_000, HAMPERS, "Corporate hampers, paid on delivery", "Christmas hampers"),
  p("P-CDY-1217", "2026-12-17", "out", 1_500, DAIRY, "Dairy, week of 7 Dec", "Wholesale accounts"),
  p("P-CARD-1218", "2026-12-18", "in", 3_600, CARDS, "Takings Mon 14 to Thu 17 Dec", "Shop"),
  p("P-VFP-1218S", "2026-12-18", "out", 3_000, VALE, "Shop produce, week of 14 Dec", "Shop"),
  p("P-VFP-1218W", "2026-12-18", "out", 2_000, VALE, "Wholesale produce, week of 7 Dec", "Wholesale accounts"),
  p("P-CARD-1221", "2026-12-21", "in", 4_800, CARDS, "Weekend takings Fri 18 to Sun 20 Dec", "Shop"),
  p("P-PAY-1221", "2026-12-21", "out", 6_000, PAYROLL, "Weekly payroll", "Company"),
  p("P-HAMPER-1223", "2026-12-23", "in", 2_500, HAMPERS, "Shop hampers, balances paid on collection", "Christmas hampers"),
  p("P-CARD-1224", "2026-12-24", "in", 4_500, CARDS, "Takings Mon 21 to Wed 23 Dec, paid before Christmas", "Shop"),
  p("P-JDL-1224", "2026-12-24", "in", 1_350, "Jericho Deli", "Deli counter supplies, fortnightly invoice", "Wholesale accounts"),
  p("P-VFP-1224", "2026-12-24", "out", 3_500, VALE, "Shop produce, week of 21 Dec (due Christmas Day)", "Shop"),
  p("P-CDY-1224", "2026-12-24", "out", 1_800, DAIRY, "Dairy, week of 14 Dec", "Wholesale accounts"),
  p("P-CARD-1229", "2026-12-29", "in", 3_800, CARDS, "Takings Thu 24 to Mon 28 Dec", "Shop"),
  p("P-PAY-1229", "2026-12-29", "out", 6_000, PAYROLL, "Weekly payroll (Monday is a bank holiday)", "Company"),
  p("P-CARD-1231", "2026-12-31", "in", 2_400, CARDS, "Takings Tue 29 to Wed 30 Dec, paid before New Year's Day", "Shop"),
  p("P-OCK-1231", "2026-12-31", "in", 1_050, "Oxford Community Kitchen", "Community meals ingredients, November", "Wholesale accounts"),
  p("P-CDY-1231", "2026-12-31", "out", 1_200, DAIRY, "Dairy, week of 21 Dec", "Wholesale accounts"),
  p("P-VFP-1231", "2026-12-31", "out", 2_000, VALE, "Shop produce, week of 28 Dec (due New Year's Day)", "Shop"),
];
