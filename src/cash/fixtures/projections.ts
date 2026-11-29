import { gbp, type Pence } from "../money";
import { londonInstant, type ISODate, type Instant } from "../time";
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
  p("P-VFP-1218S", "2026-12-18", "out", 2_767.5, VALE, "Shop produce, week of 14 Dec", "Shop"),
  p("P-TOM-1218", "2026-12-18", "out", 232.5, VALE, "Vine tomatoes, 150 kg, week of 14 Dec", "Wholesale accounts"),
  p("P-VFP-1218W", "2026-12-18", "out", 2_000, VALE, "Wholesale produce, week of 7 Dec", "Wholesale accounts"),
  p("P-CARD-1221", "2026-12-21", "in", 4_800, CARDS, "Weekend takings Fri 18 to Sun 20 Dec", "Shop"),
  p("P-PAY-1221", "2026-12-21", "out", 6_000, PAYROLL, "Weekly payroll", "Company"),
  p("P-HAMPER-1223", "2026-12-23", "in", 2_500, HAMPERS, "Shop hampers, balances paid on collection", "Christmas hampers"),
  p("P-CARD-1224", "2026-12-24", "in", 4_500, CARDS, "Takings Mon 21 to Wed 23 Dec, paid before Christmas", "Shop"),
  p("P-JDL-1224", "2026-12-24", "in", 1_350, "Jericho Deli", "Deli counter supplies, fortnightly invoice", "Wholesale accounts"),
  p("P-VFP-1224", "2026-12-24", "out", 3_267.5, VALE, "Shop produce, week of 21 Dec (due Christmas Day)", "Shop"),
  p("P-TOM-1224", "2026-12-24", "out", 232.5, VALE, "Vine tomatoes, 150 kg, week of 21 Dec", "Wholesale accounts"),
  p("P-CDY-1224", "2026-12-24", "out", 1_800, DAIRY, "Dairy, week of 14 Dec", "Wholesale accounts"),
  p("P-CARD-1229", "2026-12-29", "in", 3_800, CARDS, "Takings Thu 24 to Mon 28 Dec", "Shop"),
  p("P-PAY-1229", "2026-12-29", "out", 6_000, PAYROLL, "Weekly payroll (Monday is a bank holiday)", "Company"),
  p("P-CARD-1231", "2026-12-31", "in", 2_400, CARDS, "Takings Tue 29 to Wed 30 Dec, paid before New Year's Day", "Shop"),
  p("P-OCK-1231", "2026-12-31", "in", 1_050, "Oxford Community Kitchen", "Community meals ingredients, November", "Wholesale accounts"),
  p("P-CDY-1231", "2026-12-31", "out", 1_200, DAIRY, "Dairy, week of 21 Dec", "Wholesale accounts"),
  p("P-VFP-1231", "2026-12-31", "out", 1_767.5, VALE, "Shop produce, week of 28 Dec (due New Year's Day)", "Shop"),
  p("P-TOM-1231", "2026-12-31", "out", 232.5, VALE, "Vine tomatoes, 150 kg, week of 28 Dec", "Wholesale accounts"),
];

/**
 * FICTIONAL DEMO DATA. Fennel & Fig's standing order of vine tomatoes from Vale Fresh. The price was set on 12 Oct,
 * when Defra's wholesale price was also £1.55/kg; the market has since fallen (see the cached Defra snapshot).
 * The P-TOM-* projections above are this order at the current price.
 */
export const TOMATO_SUPPLY = {
  id: "VFP-TOM-PRICE",
  supplierId: "vale-fresh",
  product: "Vine tomatoes",
  weeklyKg: 150,
  pricePerKgPence: 155 as Pence,
  priceSetOn: "2026-10-12" as ISODate,
  /** First order a new price could apply to, and Vale Fresh's cutoff for it. */
  effectiveFrom: "2026-12-14" as ISODate,
  orderCutoff: londonInstant("2026-12-10", "12:00") as Instant,
  projectionPrefix: "P-TOM-",
} as const;

export interface ShortTermDebt {
  id: string;
  lender: string;
  lenderShort: string;
  contact: string;
  description: string;
  amountMinor: Pence;
  dueDate: ISODate;
  extension: { maxDays: number; latestDate: ISODate; feeMinor: Pence; requestBy: Instant };
  details: { label: string; value: string }[];
}

/** FICTIONAL DEMO DATA. Short-term debts due within the 28-day forecast; repayments are added to the forecast on their dates. */
export const SHORT_TERM_DEBTS: ShortTermDebt[] = [
  {
    id: "RBF-2207",
    lender: "Radcliffe Business Finance",
    lenderShort: "Radcliffe",
    contact: "servicing@radcliffe-finance.example",
    description: "Christmas stock loan, repayment 1 of 3",
    amountMinor: gbp(1_500),
    dueDate: "2026-12-21",
    extension: { maxDays: 10, latestDate: "2026-12-31", feeMinor: gbp(25), requestBy: londonInstant("2026-12-16", "17:00") },
    details: [
      { label: "Loan", value: "£4,500 taken on 6 Nov to buy Christmas hamper stock; three monthly repayments of £1,500 from Mon 21 Dec" },
      { label: "Repayment holiday", value: "One repayment can move up to 10 days for a £25 change fee, if asked by 17:00 three working days before it's due" },
    ],
  },
];
