import { describe, expect, it } from "vitest";
import { agreedTerms, checkDealEvent, parseDealEvent, previewTerms, sameDealEvent } from "./deals";
import { book, cases, event, packagingAgreed, riversideCounter } from "./test-helpers";
import type { BankLine, DealEvent } from "./types";

const check = (e: DealEvent, existing: DealEvent[] = [], bankLines: BankLine[] = [...book.bankLines]) => checkDealEvent(e, { book, bankLines, existing });

describe("parseDealEvent (shape)", () => {
  it("accepts the documented buyer reply exactly as written in the contract", () => {
    const parsed = parseDealEvent({ ...riversideCounter });
    expect(parsed).toEqual({ ok: true, event: riversideCounter });
  });

  it.each([
    ["an array", [riversideCounter], /one JSON object/],
    ["unknown fields", { ...riversideCounter, actor: "bot" }, /Unknown field\(s\): actor/],
    ["missing fields", { ...riversideCounter, evidence: undefined }, /Missing field\(s\): evidence/],
    ["fractional pence", { ...riversideCounter, amountMinor: 1800.5 }, /positive integer number of pence/],
    ["zero", { ...riversideCounter, amountMinor: 0 }, /positive integer/],
    ["negative", { ...riversideCounter, amountMinor: -100 }, /positive integer/],
    ["amount as a string", { ...riversideCounter, amountMinor: "100000" }, /positive integer/],
    ["a settled status", { ...riversideCounter, status: "settled" }, /Only bank data can settle an invoice/],
    ["an unknown status", { ...riversideCounter, status: "paid" }, /status must be one of/],
    ["an unknown kind", { ...riversideCounter, kind: "loan" }, /kind must be one of/],
    ["an impossible date", { ...riversideCounter, effectiveDate: "2026-02-30" }, /YYYY-MM-DD/],
    ["a timestamp without zone", { ...riversideCounter, recordedAt: "2026-12-04T09:05:00" }, /ISO-8601/],
    ["an unsafe eventId", { ...riversideCounter, eventId: "../../etc" }, /eventId must be/],
  ])("rejects %s with HTTP 400", (_label, input, message) => {
    const parsed = parseDealEvent(input);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.status).toBe(400);
      expect(parsed.error).toMatch(message);
    }
  });

  it("treats the same instant written differently as an identical replay", () => {
    expect(sameDealEvent(riversideCounter, { ...riversideCounter, recordedAt: "2026-12-04T09:05:00.000Z" })).toBe(true);
    expect(sameDealEvent(riversideCounter, { ...riversideCounter, amountMinor: 90_000 })).toBe(false);
  });
});

describe("checkDealEvent (business rules)", () => {
  it("accepts both demo cases", () => {
    expect(check(riversideCounter)).toEqual({ ok: true });
    expect(check(packagingAgreed)).toEqual({ ok: true });
  });

  it("validates case/source pairing and kind", () => {
    expect(check(event({ sourceId: "PKG-209" }))).toMatchObject({ ok: false, status: 422, error: expect.stringMatching(/is for RIV-1042, not PKG-209/) });
    expect(check(event({ kind: "supplier_extension" }))).toMatchObject({ ok: false, status: 422, error: expect.stringMatching(/collection case/) });
    expect(check(event({ caseId: "collect-nobody" }))).toMatchObject({ ok: false, status: 422, error: expect.stringMatching(/Unknown caseId/) });
  });

  it("checks that dates apply: collections land earlier, extensions land later, on working days", () => {
    expect(check(event({ effectiveDate: "2026-12-09" }))).toMatchObject({ ok: false, error: expect.stringMatching(/before RIV-1042's expected date/) });
    expect(check(event({ effectiveDate: "2026-12-03" }))).toMatchObject({ ok: false, error: expect.stringMatching(/before the books date/) });
    expect(check(event({ effectiveDate: "2026-12-05" }))).toMatchObject({ ok: false, error: expect.stringMatching(/not a bank working day/) });
    expect(check({ ...packagingAgreed, effectiveDate: "2026-12-08" })).toMatchObject({ ok: false, error: expect.stringMatching(/after its scheduled date/) });
    expect(check({ ...packagingAgreed, effectiveDate: "2026-12-21" })).toMatchObject({ ok: false, error: expect.stringMatching(/2026-12-18 at the latest/) });
  });

  it("never lets an invoice paid in part be collected for more than its outstanding balance", () => {
    // RIV-1042 was £5,500; the bank shows £1,000 paid on 27 Nov, so £4,500 is outstanding.
    expect(check(event({ amountMinor: 450_000 }))).toEqual({ ok: true });
    expect(check(event({ amountMinor: 450_001 }))).toMatchObject({ ok: false, status: 422, error: expect.stringMatching(/outstanding balance of RIV-1042: 450000 pence.*£1,000 already settled/) });
    // After the bank shows £1,800 more, only £2,700 can still be collected.
    const paidMonday: BankLine = { id: "b1", bookedOn: "2026-12-07", amountMinor: 180_000, sourceId: "RIV-1042", description: "Riverside", origin: "demo_bank_feed" };
    expect(check(event({ amountMinor: 270_000, effectiveDate: "2026-12-08" }), [], [...book.bankLines, paidMonday])).toEqual({ ok: true });
    expect(check(event({ amountMinor: 300_000, effectiveDate: "2026-12-08" }), [], [...book.bankLines, paidMonday])).toMatchObject({ ok: false, error: expect.stringMatching(/270000 pence/) });
  });

  it("rejects stale replies that are older than the case's latest event", () => {
    const late = event({ eventId: "late", status: "agreed", recordedAt: "2026-12-04T09:00:00Z" });
    expect(check(late, [riversideCounter])).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/Stale event/) });
    expect(check(event({ eventId: "later", status: "agreed", amountMinor: 100_000, recordedAt: "2026-12-04T09:20:00Z" }), [riversideCounter])).toEqual({ ok: true });
  });
});

describe("foldCases and terms", () => {
  it("shows a counteroffer in the preview only until it is accepted", () => {
    const state = cases([event(), packagingAgreed, riversideCounter]);
    expect(agreedTerms(state).map((t) => t.caseId)).toEqual(["extend-packaging"]);
    expect(previewTerms(state).find((t) => t.caseId === "collect-riverside")?.amountMinor).toBe(100_000);
  });

  it("lets the latest agreement set the terms; repeated agreements never add up", () => {
    const first = event({ eventId: "a1", status: "agreed", amountMinor: 180_000, recordedAt: "2026-12-04T09:05:00Z" });
    const second = event({ eventId: "a2", status: "agreed", amountMinor: 100_000, recordedAt: "2026-12-04T09:30:00Z" });
    const third = event({ eventId: "a3", status: "agreed", amountMinor: 100_000, recordedAt: "2026-12-04T09:31:00Z" });
    const terms = agreedTerms(cases([first, second, third]));
    expect(terms).toHaveLength(1);
    expect(terms[0].amountMinor).toBe(100_000);
  });

  it("drops an agreement that the counterparty later declines", () => {
    const agreed = event({ eventId: "a1", status: "agreed" });
    const declined = event({ eventId: "d1", status: "declined", recordedAt: "2026-12-04T10:00:00Z" });
    const state = cases([agreed, declined]);
    expect(agreedTerms(state)).toEqual([]);
    expect(previewTerms(state)).toEqual([]);
    expect(state.get("collect-riverside")?.status).toBe("declined");
  });
});
