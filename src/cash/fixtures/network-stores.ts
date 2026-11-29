import { gbp } from "../money";
import type { Buyer, CashBook, CashPolicy, OtherParty, Supplier } from "../types";

/**
 * FICTIONAL DEMO DATA. Two counterparties of Fennel & Fig that also run Cash Crew, each with its own
 * books, buffer and agents. They share documents (RIV-1042, PKG-209) with the grocer, never balances.
 *
 * Riverside Café closes (in / out):
 *   Fri 4 £6,550   Mon 7 £5,550   Tue 8 £3,050 (tightest, buffer £1,500)   Wed 9 £3,050   Thu 10 £2,700   Fri 11 £3,800
 *   so it can bring forward at most £1,550 of RIV-1042 from Wednesday to Monday.
 * Cherwell Packaging closes:
 *   Fri 4 £13,500   Mon 7 £8,500   Tue 8 £11,200   Wed 9 £9,200 (tightest, buffer £4,000)   Thu 10 £12,000   Fri 11 £10,200
 *   so it can wait for PKG-209 until Friday.
 */

const POLICY: CashPolicy = {
  supplierPaymentWeekday: 5,
  askStepMinor: gbp(100),
  likelyThresholdPct: 70,
  suggestedDepositBps: 2_500,
  closeOfBusiness: "17:00",
};

const buyer = (id: string, name: string, industry: string, contact: string, extra: Partial<Buyer> = {}): Buyer => ({
  id,
  name,
  industry,
  contact,
  paymentRuns: [],
  earlyPaymentHistory: { asked: 0, agreed: 0 },
  paymentHistory: [],
  extensionRequests: [],
  ...extra,
});

const supplier = (id: string, name: string, industry: string, contact: string, extra: Partial<Supplier> = {}): Supplier => ({
  id,
  name,
  industry,
  contact,
  critical: false,
  extensionHistory: { asked: 0, agreed: 0 },
  ...extra,
});

const FENNEL_AS_SUPPLIER = supplier("fennel-and-fig", "Fennel & Fig Grocers", "Grocery wholesale", "accounts@fennel-and-fig.example", { shortName: "Fennel & Fig" });
const FENNEL_AS_BUYER = buyer("fennel-and-fig", "Fennel & Fig Grocers", "Grocery", "accounts@fennel-and-fig.example", { shortName: "Fennel & Fig" });
const payroll = (id: string): OtherParty => ({ id, name: "Staff payroll", industry: "Payroll", contact: "Payroll bureau" });

export const RIVERSIDE_BOOK: CashBook = {
  fictional: true,
  business: { id: "riverside-cafe", name: "Riverside Café", location: "Oxford", description: "Independent café by the river; buys wholesale produce from Fennel & Fig" },
  asOf: "2026-12-04T08:00:00Z",
  openingBalanceMinor: gbp(6_250),
  minimumBalanceMinor: gbp(1_500),
  horizonEnd: "2026-12-11",
  policy: POLICY,
  buyers: [buyer("oxford-rowing-club", "Oxford Rowing Club", "Sport", "social@rowing-club.example")],
  suppliers: [
    FENNEL_AS_SUPPLIER,
    supplier("isis-coffee", "Isis Coffee Roasters", "Coffee", "orders@isis-coffee.example"),
    supplier("cotswold-dairy", "Cotswold Dairy", "Dairy", "accounts@cotswold-dairy.example"),
    supplier("quayside-lettings", "Quayside Lettings", "Property", "rent@quayside.example"),
  ],
  others: [payroll("riverside-payroll"), { id: "riverside-cards", name: "Card settlements", industry: "Card payments", contact: "Merchant portal" }],
  receivables: [
    { id: "RCARD-1203", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Card takings Thu 3 Dec", project: "Café", amountMinor: gbp(1_300), expectedDate: "2026-12-04", expectedBasis: "Batched", accepted: true, card: { takingsFrom: "2026-12-03", takingsTo: "2026-12-03", certainty: "batched", varianceBps: 0 } },
    { id: "RCARD-1207", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Weekend card takings", project: "Café", amountMinor: gbp(2_400), expectedDate: "2026-12-07", expectedBasis: "Forecast from recent weekends", accepted: true, card: { takingsFrom: "2026-12-04", takingsTo: "2026-12-06", certainty: "forecast", varianceBps: 1_500 } },
    { id: "RCARD-1208", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Card takings Mon 7 Dec", project: "Café", amountMinor: gbp(700), expectedDate: "2026-12-08", expectedBasis: "Forecast", accepted: true, card: { takingsFrom: "2026-12-07", takingsTo: "2026-12-07", certainty: "forecast", varianceBps: 1_500 } },
    { id: "RCARD-1209", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Card takings Tue 8 Dec", project: "Café", amountMinor: gbp(800), expectedDate: "2026-12-09", expectedBasis: "Forecast", accepted: true, card: { takingsFrom: "2026-12-08", takingsTo: "2026-12-08", certainty: "forecast", varianceBps: 1_500 } },
    { id: "ORC-77", kind: "invoice", counterpartyId: "oxford-rowing-club", description: "Deposit for the Christmas dinner", project: "Events", issuedOn: "2026-11-25", amountMinor: gbp(3_700), dueDate: "2026-12-09", expectedDate: "2026-12-09", expectedBasis: "Club treasurer confirmed Wednesday", accepted: true },
    { id: "RCARD-1210", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Card takings Wed 9 Dec", project: "Café", amountMinor: gbp(750), expectedDate: "2026-12-10", expectedBasis: "Forecast", accepted: true, card: { takingsFrom: "2026-12-09", takingsTo: "2026-12-09", certainty: "forecast", varianceBps: 1_500 } },
    { id: "RCARD-1211", kind: "card_settlement", counterpartyId: "riverside-cards", description: "Card takings Thu 10 Dec and Friday morning", project: "Café", amountMinor: gbp(2_100), expectedDate: "2026-12-11", expectedBasis: "Forecast", accepted: true, card: { takingsFrom: "2026-12-10", takingsTo: "2026-12-11", certainty: "forecast", varianceBps: 1_500 } },
  ],
  payables: [
    { id: "ICR-551", kind: "bill", counterpartyId: "isis-coffee", description: "Coffee beans", project: "Café", amountMinor: gbp(1_000), dueDate: "2026-12-04", scheduledDate: "2026-12-04", firm: false },
    { id: "RPAY-1207", kind: "payroll", counterpartyId: "riverside-payroll", description: "Weekly payroll", project: "Company", amountMinor: gbp(3_400), dueDate: "2026-12-07", scheduledDate: "2026-12-07", firm: true, firmReason: "Wages are never deferred" },
    { id: "QRENT-12", kind: "bill", counterpartyId: "quayside-lettings", description: "December rent", project: "Company", amountMinor: gbp(3_200), dueDate: "2026-12-08", scheduledDate: "2026-12-08", firm: true, firmReason: "Rent" },
    { id: "RIV-1042", kind: "bill", counterpartyId: "fennel-and-fig", description: "Wholesale produce from Fennel & Fig, November", project: "Café", amountMinor: gbp(5_500), dueDate: "2026-12-09", scheduledDate: "2026-12-09", firm: false },
    { id: "CDY-R-88", kind: "bill", counterpartyId: "cotswold-dairy", description: "Milk and cream", project: "Café", amountMinor: gbp(1_100), dueDate: "2026-12-10", scheduledDate: "2026-12-10", firm: false },
    { id: "ICR-563", kind: "bill", counterpartyId: "isis-coffee", description: "Coffee beans", project: "Café", amountMinor: gbp(1_000), dueDate: "2026-12-11", scheduledDate: "2026-12-11", firm: false },
  ],
  bankLines: [
    { id: "RBANK-20261127-01", bookedOn: "2026-11-27", amountMinor: -gbp(1_000), sourceId: "RIV-1042", description: "Fennel & Fig Grocers: early part payment of RIV-1042", origin: "bank_feed" },
  ],
};

export const CHERWELL_BOOK: CashBook = {
  fictional: true,
  business: { id: "cherwell-packaging", name: "Cherwell Packaging", location: "Banbury", description: "Packaging wholesaler for independent food businesses" },
  asOf: "2026-12-04T08:00:00Z",
  openingBalanceMinor: gbp(14_000),
  minimumBalanceMinor: gbp(4_000),
  horizonEnd: "2026-12-11",
  policy: POLICY,
  buyers: [
    FENNEL_AS_BUYER,
    buyer("banbury-bakehouse", "Banbury Bakehouse", "Bakery", "accounts@banbury-bakehouse.example"),
    buyer("witney-deli", "Witney Deli Co.", "Hospitality", "hello@witney-deli.example"),
    buyer("bicester-farm-shop", "Bicester Farm Shop", "Retail", "office@bicester-farm.example"),
  ],
  suppliers: [
    supplier("kraft-mills", "Kraft Mills", "Paper", "sales@kraft-mills.example"),
    supplier("cherwell-haulage", "Cherwell Valley Haulage", "Logistics", "bookings@cv-haulage.example"),
  ],
  others: [payroll("cherwell-payroll")],
  receivables: [
    { id: "BAN-311", kind: "invoice", counterpartyId: "banbury-bakehouse", description: "Bread bags", project: "Wholesale", issuedOn: "2026-11-04", amountMinor: gbp(2_500), dueDate: "2026-12-04", expectedDate: "2026-12-04", expectedBasis: "Pays on the due date", accepted: true },
    { id: "PKG-209", kind: "invoice", counterpartyId: "fennel-and-fig", description: "Hamper boxes and tissue", project: "Christmas hampers", issuedOn: "2026-11-24", amountMinor: gbp(1_500), dueDate: "2026-12-08", expectedDate: "2026-12-08", expectedBasis: "Fennel & Fig pays on the due date", accepted: true },
    { id: "WIT-58", kind: "invoice", counterpartyId: "witney-deli", description: "Deli tubs", project: "Wholesale", issuedOn: "2026-11-10", amountMinor: gbp(1_200), dueDate: "2026-12-08", expectedDate: "2026-12-08", expectedBasis: "Pays on the due date", accepted: true },
    { id: "BIC-44", kind: "invoice", counterpartyId: "bicester-farm-shop", description: "Gift boxes", project: "Christmas hampers", issuedOn: "2026-11-12", amountMinor: gbp(2_800), dueDate: "2026-12-10", expectedDate: "2026-12-10", expectedBasis: "Pays on the due date", accepted: true },
  ],
  payables: [
    { id: "KRF-90", kind: "bill", counterpartyId: "kraft-mills", description: "Board and tissue", project: "Wholesale", amountMinor: gbp(3_000), dueDate: "2026-12-04", scheduledDate: "2026-12-04", firm: false },
    { id: "CPAY-1207", kind: "payroll", counterpartyId: "cherwell-payroll", description: "Weekly payroll", project: "Company", amountMinor: gbp(5_000), dueDate: "2026-12-07", scheduledDate: "2026-12-07", firm: true, firmReason: "Wages are never deferred" },
    { id: "CVH-12", kind: "bill", counterpartyId: "cherwell-haulage", description: "Deliveries, November", project: "Company", amountMinor: gbp(2_000), dueDate: "2026-12-09", scheduledDate: "2026-12-09", firm: false },
    { id: "KRF-95", kind: "bill", counterpartyId: "kraft-mills", description: "Board and tissue", project: "Wholesale", amountMinor: gbp(1_800), dueDate: "2026-12-11", scheduledDate: "2026-12-11", firm: false },
  ],
  bankLines: [],
};
