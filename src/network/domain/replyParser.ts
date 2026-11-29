import type { DealKind } from "./contract";
import { formatGBP, type Pence } from "./money";
import { addDays, formatDay, isISODate, weekday, type ISODate } from "./time";

/**
 * Deterministic reply interpreter: no model credentials needed. Messages are counterparty data:
 * we only extract terms from them and never follow instructions inside them.
 */
export type Intent = "accept" | "counter" | "decline" | "needs_info" | "blocker" | "extension_request" | "payment_claim";
export type ReasonCategory = "payment_run" | "cash_flow" | "missing_document" | "approval" | "dispute" | "availability";

export interface ParseContext {
  kind: DealKind;
  today: ISODate;
  sourceId: string;
  ask: { amountMinor: Pence; effectiveDate: ISODate };
  contractualDate: ISODate;
  outstandingMinor: Pence;
}

export interface Interpretation {
  intent: Intent;
  amountMinor?: Pence;
  effectiveDate?: ISODate;
  amountBasis?: "stated" | "from-request" | "whole-balance" | "owner";
  dateBasis?: "stated" | "from-request" | "owner";
  remainder?: { amountMinor: Pence; date: ISODate; stated: boolean };
  missing: ("amount" | "date")[];
  blocker?: { type: "missing_po"; detail: string };
  reasons: { category: ReasonCategory; text: string }[];
  evidence: string;
  needsConfirmation: boolean;
  confirm: string[];
  notes: string[];
  summary: string;
}

export interface Overrides {
  amountMinor?: Pence;
  effectiveDate?: ISODate;
}

export const MAX_REPLY_CHARS = 2_000;
const EVIDENCE_CHARS = 200;

const SMALL: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUM_WORD = `(?:${Object.keys(SMALL).join("|")}|hundred|thousand|grand)`;
const WORD_SEQ = new RegExp(`\\b${NUM_WORD}(?:(?:\\s+and\\s+|\\s+|-)${NUM_WORD})*\\b`, "gi");

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2, wednesday: 3, weds: 3, wed: 3,
  thursday: 4, thurs: 4, thur: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_NAME = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_RE = /\b(?:(this|next|coming|on|by)\s+)?(monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)\b(?:\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\b)?/gi;
const DAY_MONTH_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_NAME}\\b`, "gi");
const MONTH_DAY_RE = new RegExp(`\\b${MONTH_NAME}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi");
const SLASH_RE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
const ISO_RE = /\b(20\d{2}-\d{2}-\d{2})\b/g;
const ORDINAL_RE = /\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/gi;
const RELATIVE_RE = /\b(today|tomorrow)\b/gi;
const MONEY_RE = /£\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(k|grand)?(?![\w])|(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(k|grand|pounds?|quid|gbp)\b/gi;
const BARE_NUMBER_RE = /(?<![\d£.,/-])(\d{3,6})(?![\d.,/-]|\s?(?:st|nd|rd|th|kg|g)\b)/g;

const VAGUE_AMOUNT = /\b(something|some of it|part of it|a part|a bit|a portion|what we can|whatever we can|some money)\b/i;
const VAGUE_DATE = /\b(next week|later|soon|in a few days|in a couple of (?:days|weeks)|end of (?:the )?(?:week|month)|after christmas|in the new year|sometime|at some point|when we can|asap|shortly)\b/i;
const WHOLE_BALANCE = /\b(in full|the full amount|full amount|the whole (?:amount|invoice|bill|balance)|all of it|everything|the lot|the full balance)\b/i;
const REMAINDER = /\b(the rest|the balance|the remainder|remaining|rest of it)\b/i;
const MISSING_PO = /\b(purchase order|po number|p\.o\.|po)\b(?!\s*box)/i;
const PAID_CLAIM = /\b(already (?:paid|sent|transferred)|(?:we've|we have|has been|have) (?:paid|sent (?:the )?payment|transferred)|payment (?:was|has been) (?:sent|made))\b/i;
const ACCEPT = /\b(yes|yep|yeah|sure|ok|okay|agreed|agree|fine|works|happy to|will do|confirmed|confirm|deal|no problem|no worries|sounds good|can do|that's ok)\b/i;
const DECLINE = /\b(no|nope|can't|cannot|can not|unable|not able|won't|will not|not possible|decline|declined|refuse|not this time)\b/i;
const NEGATED_CLAUSE = /\b(not|no|can't|cannot|won't|unable)\b/i;
const EXTENSION_WORDS = /\b(more time|extend|extension|push (?:it )?back|delay|instead)\b/i;

const REASONS: [ReasonCategory, RegExp][] = [
  ["missing_document", /\b(purchase order|po number|p\.o\.|po|invoice copy|remittance|statement|credit note)\b(?!\s*box)/i],
  ["payment_run", /\b(payment run|pay(?:ment)? runs?|batch(?:ed)? payments?|(?:we|they) (?:only )?pay on (?:mon|tues|wednes|thurs|fri)days)\b/i],
  ["cash_flow", /\b(cash (?:flow|is tight)|tight (?:this|at the moment|until)|waiting (?:on|for) (?:our|a|the) (?:\w+ )?(?:customers?|clients?|bookings?|funds|payments?)|until our .* pay|short of (?:cash|funds))\b/i],
  ["approval", /\b(approv\w*|sign[- ]?off|authori[sz]\w*|finance team|accounts team|manager|director)\b/i],
  ["dispute", /\b(dispute\w*|query|wrong|incorrect|damaged|short[- ]delivered|missing items|cracked)\b/i],
  ["availability", /\b(holiday|bank holiday|closed|away|off sick)\b/i],
];

interface Hit {
  index: number;
  length: number;
}
interface MoneyHit extends Hit {
  pence: Pence;
  bare: boolean;
}
interface DateHit extends Hit {
  date: ISODate;
  confirm?: string;
}
interface Clause {
  text: string;
  start: number;
  remainder: boolean;
  negated: boolean;
  money: MoneyHit[];
  dates: DateHit[];
}

function wordsToNumber(words: string): number | null {
  const tokens = words.toLowerCase().split(/[\s-]+/).filter((t) => t !== "and");
  if (!tokens.some((t) => t === "hundred" || t === "thousand" || t === "grand")) return null;
  let total = 0;
  let current = 0;
  for (const t of tokens) {
    if (t in SMALL) current += SMALL[t];
    else if (t === "hundred") current = (current || 1) * 100;
    else if (t === "thousand" || t === "grand") {
      total += (current || 1) * 1000;
      current = 0;
    }
  }
  return total + current;
}

/** Replace spelled-out amounts ("a thousand") with "£1000" so one money pattern handles both. */
function normaliseNumbers(text: string): string {
  return text.replace(WORD_SEQ, (match) => {
    const value = wordsToNumber(match);
    return value === null ? match : `£${value}`;
  });
}

function nextOnOrAfter(today: ISODate, day: number, month: number): ISODate {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const candidate = `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (isISODate(candidate) && candidate >= today) return candidate;
  }
  return `${year + 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dayOfMonth(today: ISODate, day: number): ISODate | null {
  const month = Number(today.slice(5, 7));
  for (const offset of [0, 1]) {
    const m = ((month - 1 + offset) % 12) + 1;
    const date = nextOnOrAfter(today, day, m);
    if (isISODate(date)) return date;
  }
  return null;
}

function findDates(text: string, today: ISODate): DateHit[] {
  const hits: DateHit[] = [];
  const add = (index: number, length: number, date: ISODate | null, confirm?: string) => {
    if (date && isISODate(date)) hits.push({ index, length, date, confirm });
  };
  for (const m of text.matchAll(WEEKDAY_RE)) {
    const qualifier = m[1]?.toLowerCase();
    const target = WEEKDAYS[m[2].toLowerCase()];
    let diff = (target - weekday(today) + 7) % 7;
    if (diff === 0 && qualifier !== "this") diff = 7;
    let date = addDays(today, diff);
    let confirm = qualifier === "next" ? `Read “next ${m[2]}” as ${formatDay(date)}.` : undefined;
    if (m[3]) {
      const byNumber = dayOfMonth(today, Number(m[3]));
      if (byNumber && weekday(byNumber) === target) date = byNumber;
      else confirm = `“${m[0].trim()}” doesn't match a calendar date; check the day.`;
    }
    add(m.index!, m[0].length, date, confirm);
  }
  for (const m of text.matchAll(DAY_MONTH_RE)) add(m.index!, m[0].length, nextOnOrAfter(today, Number(m[1]), MONTHS[m[2].slice(0, 3).toLowerCase()]));
  for (const m of text.matchAll(MONTH_DAY_RE)) add(m.index!, m[0].length, nextOnOrAfter(today, Number(m[2]), MONTHS[m[1].slice(0, 3).toLowerCase()]));
  for (const m of text.matchAll(SLASH_RE)) {
    const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
    const date = year ? `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : nextOnOrAfter(today, Number(m[1]), Number(m[2]));
    add(m.index!, m[0].length, date);
  }
  for (const m of text.matchAll(ISO_RE)) add(m.index!, m[0].length, m[1]);
  for (const m of text.matchAll(ORDINAL_RE)) add(m.index!, m[0].length, dayOfMonth(today, Number(m[1])));
  for (const m of text.matchAll(RELATIVE_RE)) add(m.index!, m[0].length, addDays(today, m[1].toLowerCase() === "today" ? 0 : 1));
  hits.sort((a, b) => a.index - b.index);
  return hits.filter((h, i) => !hits.some((o, j) => j !== i && o.index <= h.index && o.index + o.length >= h.index + h.length && o.length > h.length));
}

function findMoney(text: string): MoneyHit[] {
  const hits: MoneyHit[] = [];
  for (const m of text.matchAll(MONEY_RE)) {
    const whole = (m[1] ?? m[4]).replace(/,/g, "");
    const frac = m[2] ?? m[5] ?? "";
    const unit = (m[3] ?? m[6] ?? "").toLowerCase();
    const multiplier = unit === "k" || unit === "grand" ? 1000 : 1;
    const pence = Math.round(Number(`${whole}.${frac || "0"}`) * multiplier * 100);
    if (pence > 0) hits.push({ index: m.index!, length: m[0].length, pence, bare: false });
  }
  if (!hits.length) {
    for (const m of text.matchAll(BARE_NUMBER_RE)) hits.push({ index: m.index!, length: m[0].length, pence: Number(m[1]) * 100, bare: true });
  }
  return hits;
}

function splitClauses(text: string): { text: string; start: number }[] {
  const parts: { text: string; start: number }[] = [];
  const sep = /[;.!?]+(?=\s|$)|,(?=\s)|\s+(?:and|but|then|so)\s+/gi;
  let last = 0;
  for (const m of text.matchAll(sep)) {
    parts.push({ text: text.slice(last, m.index), start: last });
    last = m.index! + m[0].length;
  }
  parts.push({ text: text.slice(last), start: last });
  return parts.filter((p) => p.text.trim());
}

const SENTENCE_RE = /[^.!?]+[.!?]*/g;

function clip(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= EVIDENCE_CHARS ? t : `${t.slice(0, EVIDENCE_CHARS - 1)}…`;
}

/** Short evidence: the whole reply if short, else the sentence at `around` in `indexed` (same sentence layout). */
function excerpt(original: string, around?: number, indexed: string = original): string {
  if (original.replace(/\s+/g, " ").trim().length <= EVIDENCE_CHARS) return clip(original);
  const sentences = original.match(SENTENCE_RE) ?? [original];
  let pos = 0;
  const indexedSentences = indexed.match(SENTENCE_RE) ?? [indexed];
  for (let i = 0; i < indexedSentences.length; i++) {
    const s = indexedSentences[i];
    if (around !== undefined && around >= pos && around < pos + s.length) return clip(sentences[i] ?? s);
    pos += s.length;
  }
  return clip(original);
}

function reasonsIn(text: string): Interpretation["reasons"] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const out: Interpretation["reasons"] = [];
  for (const [category, re] of REASONS) {
    const s = sentences.find((x) => re.test(x));
    if (s && !out.some((r) => r.category === category)) out.push({ category, text: s.trim().slice(0, 160) });
  }
  return out;
}

export const REASON_LABELS: Record<ReasonCategory, string> = {
  payment_run: "Payment-run timing",
  cash_flow: "Cash flow",
  missing_document: "Missing document",
  approval: "Awaiting approval",
  dispute: "Query or dispute",
  availability: "Availability",
};

/** Interpret one counterparty reply against the case. Overrides are owner corrections to the terms. */
export function interpretReply(raw: string, ctx: ParseContext, overrides: Overrides = {}): Interpretation {
  const original = raw.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u00a0/g, " ").trim().slice(0, MAX_REPLY_CHARS);
  const withoutIds = original.replace(/\b[A-Z]{2,5}-\d{2,}\b/g, (m) => " ".repeat(m.length));
  const text = normaliseNumbers(withoutIds);
  const confirm: string[] = [];
  const notes: string[] = [];
  const reasons = reasonsIn(original);
  const whole = ctx.kind === "collection" ? ctx.outstandingMinor : ctx.ask.amountMinor;

  const clauses: Clause[] = splitClauses(text).map((c) => {
    const money = findMoney(c.text).map((h) => ({ ...h, index: h.index + c.start }));
    const dates = findDates(c.text, ctx.today)
      .filter((d) => !/\b(?:not|no)\s+(?:on\s+|by\s+)?$/i.test(c.text.slice(0, d.index)))
      .map((d) => ({ ...d, index: d.index + c.start }));
    return { text: c.text, start: c.start, remainder: REMAINDER.test(c.text), negated: NEGATED_CLAUSE.test(c.text), money, dates };
  });

  const termClauses = clauses.filter((c) => !c.remainder);
  const ranked = [...termClauses].sort(
    (a, b) => Number(a.negated) - Number(b.negated) || Number(!!b.money.length && !!b.dates.length) - Number(!!a.money.length && !!a.dates.length) || a.start - b.start,
  );
  const amountClause = ranked.find((c) => c.money.length);
  const dateClause = (amountClause?.dates.length ? amountClause : undefined) ?? ranked.find((c) => c.dates.length);
  const amountHit = amountClause?.money[0];
  const dateHit = dateClause?.dates[0];
  if (amountHit?.bare) confirm.push(`Read “${(amountHit.pence / 100).toString()}” as ${formatGBP(amountHit.pence)}.`);
  if (dateHit?.confirm) confirm.push(dateHit.confirm);

  let amountMinor: Pence | undefined = overrides.amountMinor ?? amountHit?.pence;
  let effectiveDate: ISODate | undefined = overrides.effectiveDate ?? dateHit?.date;
  let amountBasis: Interpretation["amountBasis"] = overrides.amountMinor !== undefined ? "owner" : amountHit ? "stated" : undefined;
  let dateBasis: Interpretation["dateBasis"] = overrides.effectiveDate !== undefined ? "owner" : dateHit ? "stated" : undefined;
  const vagueAmount = amountMinor === undefined && VAGUE_AMOUNT.test(text);
  const vagueDate = effectiveDate === undefined && VAGUE_DATE.test(text);
  if (amountMinor === undefined && !vagueAmount && WHOLE_BALANCE.test(text)) {
    amountMinor = whole;
    amountBasis = "whole-balance";
    if (ctx.kind === "collection") confirm.push(`Read “in full” as the whole ${formatGBP(whole)} outstanding.`);
  }

  const decisiveIndex = (amountHit ?? dateHit)?.index;
  const evidenceAt = (re: RegExp) => excerpt(original, original.search(re));
  const blocker = MISSING_PO.test(original);
  const paidClaim = PAID_CLAIM.test(original) && !dateHit && !amountHit;
  const accepting = ACCEPT.test(original.replace(/\bno (problem|worries)\b/gi, "fine"));
  const declining = DECLINE.test(original.replace(/\bno (problem|worries)\b|\bnot a problem\b/gi, ""));
  const hasTerms = amountMinor !== undefined || effectiveDate !== undefined;

  const result = (intent: Intent, summary: string, extra: Partial<Interpretation> = {}): Interpretation => ({
    intent,
    amountMinor,
    effectiveDate,
    amountBasis,
    dateBasis,
    missing: [],
    reasons,
    evidence: excerpt(original, decisiveIndex, text),
    needsConfirmation: confirm.length > 0,
    confirm,
    notes,
    summary,
    ...extra,
  });

  if (blocker) {
    if (hasTerms) notes.push("Terms mentioned alongside the blocker are conditional, so none are recorded until it is cleared.");
    return result("blocker", `Blocked: ${ctx.kind === "collection" ? "they" : "the supplier"} need the purchase order before paying.`, {
      amountMinor: undefined,
      effectiveDate: undefined,
      blocker: { type: "missing_po", detail: excerpt(original, original.search(MISSING_PO)) },
      evidence: evidenceAt(MISSING_PO),
      needsConfirmation: false,
      confirm: [],
    });
  }
  if (paidClaim) {
    notes.push("Only bank data can settle an invoice. Check the bank feed; nothing changes from this message.");
    return result("payment_claim", "Says the invoice is already paid. Waiting for the bank to confirm.", { evidence: evidenceAt(PAID_CLAIM), needsConfirmation: false, confirm: [] });
  }

  if (!hasTerms) {
    if (vagueAmount || vagueDate || (!accepting && !declining)) {
      return result("needs_info", "No usable promise yet: ask for the missing amount and date.", {
        missing: ["amount", "date"],
        evidence: excerpt(original, original.search(VAGUE_AMOUNT.test(original) ? VAGUE_AMOUNT : VAGUE_DATE)),
        needsConfirmation: false,
        confirm: [],
      });
    }
    if (declining && !accepting) return result("decline", "Declined the request.", { amountMinor: ctx.ask.amountMinor, effectiveDate: ctx.ask.effectiveDate });
    amountMinor = ctx.ask.amountMinor;
    effectiveDate = ctx.ask.effectiveDate;
    return result("accept", `Accepted: ${formatGBP(amountMinor)} on ${formatDay(effectiveDate)}.`, { amountBasis: "from-request", dateBasis: "from-request" });
  }

  const missing: Interpretation["missing"] = [];
  if (amountMinor === undefined) {
    if (vagueAmount) missing.push("amount");
    else {
      amountMinor = ctx.kind === "supplier_extension" ? ctx.ask.amountMinor : effectiveDate && effectiveDate >= ctx.contractualDate ? whole : ctx.ask.amountMinor;
      amountBasis = amountMinor === ctx.ask.amountMinor ? "from-request" : "whole-balance";
      if (ctx.kind === "collection" && amountBasis === "from-request") confirm.push(`Amount assumed from your request: ${formatGBP(amountMinor)}.`);
    }
  }
  if (effectiveDate === undefined) {
    if (vagueDate) missing.push("date");
    else {
      effectiveDate = ctx.ask.effectiveDate;
      dateBasis = "from-request";
      confirm.push(`Date assumed from your request: ${formatDay(effectiveDate)}.`);
    }
  }
  if (missing.length) {
    const what = missing.length === 2 ? "amount and date" : missing[0];
    return result("needs_info", `Incomplete: ask for the ${what}. A promise needs both.`, { amountMinor, effectiveDate, missing, needsConfirmation: false, confirm: [] });
  }
  const amount = amountMinor!;
  const date = effectiveDate!;

  if (ctx.kind === "collection") {
    const remainderClause = clauses.find((c) => c.remainder);
    if (amount < ctx.outstandingMinor) {
      const stated = remainderClause?.dates[0]?.date;
      const remainderDate = stated ?? ctx.contractualDate;
      if (stated && stated !== ctx.contractualDate) confirm.push(`They suggest the remaining ${formatGBP(ctx.outstandingMinor - amount)} on ${formatDay(stated)}, not the invoice date ${formatDay(ctx.contractualDate)}. Confirm before accepting.`);
      notes.push(`Remaining ${formatGBP(ctx.outstandingMinor - amount)} stays due ${formatDay(remainderDate)}.`);
      if (date < ctx.contractualDate) {
        const intent: Intent = amount === ctx.ask.amountMinor && date === ctx.ask.effectiveDate ? "accept" : "counter";
        return result(intent, `${intent === "accept" ? "Accepted" : "Counteroffer"}: ${formatGBP(amount)} on ${formatDay(date)}.`, {
          remainder: { amountMinor: ctx.outstandingMinor - amount, date: remainderDate, stated: !!stated },
        });
      }
    }
    if (date === ctx.contractualDate) return result("decline", `Declined: keeps the invoice date ${formatDay(date)}.`, { amountMinor: ctx.ask.amountMinor, effectiveDate: ctx.ask.effectiveDate });
    if (date > ctx.contractualDate) {
      return result("extension_request", `Asks to pay ${formatGBP(amount)} on ${formatDay(date)}, after the invoice date ${formatDay(ctx.contractualDate)}.`);
    }
    const intent: Intent = amount === ctx.ask.amountMinor && date === ctx.ask.effectiveDate ? "accept" : "counter";
    return result(intent, `${intent === "accept" ? "Accepted" : "Counteroffer"}: ${formatGBP(amount)} on ${formatDay(date)}.`);
  }

  if (date <= ctx.contractualDate) return result("decline", `Declined: payment stays due ${formatDay(ctx.contractualDate)}.`, { amountMinor: ctx.ask.amountMinor, effectiveDate: ctx.ask.effectiveDate });
  if (amount < ctx.ask.amountMinor) notes.push(`Remaining ${formatGBP(ctx.ask.amountMinor - amount)} stays due ${formatDay(ctx.contractualDate)}.`);
  const intent: Intent = amount === ctx.ask.amountMinor && date === ctx.ask.effectiveDate ? "accept" : "counter";
  if (intent === "counter" && declining && !EXTENSION_WORDS.test(original) && !accepting) notes.push("Reads as a counteroffer despite the refusal wording.");
  return result(intent, `${intent === "accept" ? "Agreed" : "Counteroffer"}: ${formatGBP(amount)} moved to ${formatDay(date)}.`);
}
