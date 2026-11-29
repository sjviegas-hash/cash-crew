import { describe, expect, it } from "vitest";
import { CASES } from "./cases";
import { interpretReply, type ParseContext } from "./replyParser";

const ctxFor = (caseId: keyof typeof CASES): ParseContext => {
  const def = CASES[caseId];
  return { kind: def.kind, today: "2026-12-04", sourceId: def.source.id, ask: def.ask, contractualDate: def.source.contractualDate, outstandingMinor: def.outstandingMinor };
};
const riv = (text: string) => interpretReply(text, ctxFor("collect-riverside"));
const pkg = (text: string) => interpretReply(text, ctxFor("extend-packaging"));

describe("interpretReply · Riverside (collection)", () => {
  it("reads the exact counteroffer: £1,000 on Monday, the rest stays Wednesday", () => {
    const r = riv("We can send £1,000 Monday and pay the rest Wednesday.");
    expect(r).toMatchObject({ intent: "counter", amountMinor: 100000, effectiveDate: "2026-12-07", amountBasis: "stated", dateBasis: "stated", needsConfirmation: false });
    expect(r.remainder).toEqual({ amountMinor: 350000, date: "2026-12-09", stated: true });
    expect(r.evidence).toBe("We can send £1,000 Monday and pay the rest Wednesday.");
  });

  it("resolves “a thousand Monday” from case context (GBP, this week's Monday)", () => {
    expect(riv("We can do a thousand Monday.")).toMatchObject({ intent: "counter", amountMinor: 100000, effectiveDate: "2026-12-07", needsConfirmation: false });
  });

  it("asks for both missing amount and date on “something next week”", () => {
    const r = riv("We can do something next week.");
    expect(r.intent).toBe("needs_info");
    expect(r.missing).toEqual(["amount", "date"]);
    expect(r.amountMinor).toBeUndefined();
  });

  it("treats a full agreement as acceptance of the requested terms", () => {
    expect(riv("Yes, we'll add £1,800 to Monday's payment run.")).toMatchObject({ intent: "accept", amountMinor: 180000, effectiveDate: "2026-12-07" });
    expect(riv("Yes")).toMatchObject({ intent: "accept", amountMinor: 180000, effectiveDate: "2026-12-07", amountBasis: "from-request" });
    expect(riv("No problem")).toMatchObject({ intent: "accept" });
  });

  it("recognises a decline, including “we'll pay on the invoice date”", () => {
    expect(riv("No.").intent).toBe("decline");
    expect(riv("Sorry, we can't pay early this time. It'll go out on Wednesday as invoiced.")).toMatchObject({ intent: "decline", amountMinor: 180000, effectiveDate: "2026-12-07" });
  });

  it("tags a missing purchase order as a blocker without inventing terms", () => {
    const r = riv("We need the purchase order before we can pay.");
    expect(r).toMatchObject({ intent: "blocker", blocker: { type: "missing_po" }, amountMinor: undefined, effectiveDate: undefined });
    expect(r.reasons.map((x) => x.category)).toContain("missing_document");
    expect(riv("Can't pay Monday without the PO number for RIV-1042.").intent).toBe("blocker");
    expect(riv("Send it to our PO Box 12 and we'll pay £1,800 Monday.").intent).toBe("accept");
  });

  it("records a request to pay after the invoice date as an extension request with its reason", () => {
    const r = riv("Could we pay on Friday 18th instead? Cash is tight until our Christmas bookings pay.");
    expect(r).toMatchObject({ intent: "extension_request", effectiveDate: "2026-12-18", amountMinor: 450000 });
    expect(r.reasons[0]).toMatchObject({ category: "cash_flow" });
  });

  it("never treats “already paid” as settlement", () => {
    const r = riv("We've already paid this one.");
    expect(r.intent).toBe("payment_claim");
    expect(r.amountMinor).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/Only bank data can settle/);
  });

  it("asks for confirmation when terms are assumed or read loosely", () => {
    expect(riv("We can only do £1,000")).toMatchObject({ intent: "counter", amountMinor: 100000, effectiveDate: "2026-12-07", needsConfirmation: true });
    expect(riv("We can do 1000 Monday")).toMatchObject({ amountMinor: 100000, needsConfirmation: true });
    expect(riv("We could pay next Monday").needsConfirmation).toBe(true);
  });

  it("parses common money and date formats and ignores invoice numbers", () => {
    expect(riv("£1.2k on 7 December")).toMatchObject({ amountMinor: 120000, effectiveDate: "2026-12-07" });
    expect(riv("1,500 pounds on 07/12")).toMatchObject({ amountMinor: 150000, effectiveDate: "2026-12-07" });
    expect(riv("fifteen hundred on Dec 8 for RIV-1042")).toMatchObject({ amountMinor: 150000, effectiveDate: "2026-12-08" });
    expect(riv("We can pay £900 today")).toMatchObject({ intent: "counter", amountMinor: 90000, effectiveDate: "2026-12-04" });
  });

  it("keeps the original reply short and intact as evidence", () => {
    const long = `${"Thanks for the note about the order. ".repeat(6)}We can send £1,000 Monday and pay the rest Wednesday. ${"Kind regards from all of us. ".repeat(4)}`;
    const r = riv(long);
    expect(r.evidence).toBe("We can send £1,000 Monday and pay the rest Wednesday.");
    expect(r.evidence.length).toBeLessThanOrEqual(200);
  });
});

describe("interpretReply · Cherwell Packaging (supplier extension)", () => {
  it("reads the supplier's agreement to move PKG-209 to Friday", () => {
    expect(pkg("Friday 11th is fine for PKG-209.")).toMatchObject({ intent: "accept", amountMinor: 150000, effectiveDate: "2026-12-11" });
  });

  it("reads a different date as a counteroffer and ignores the negated date", () => {
    expect(pkg("We can do Thursday 10th, not Friday.")).toMatchObject({ intent: "counter", amountMinor: 150000, effectiveDate: "2026-12-10" });
  });

  it("reads a partial deferral", () => {
    const r = pkg("We can move £750 to Friday; the rest is still due Tuesday.");
    expect(r).toMatchObject({ intent: "counter", amountMinor: 75000, effectiveDate: "2026-12-11" });
    expect(r.notes.join(" ")).toMatch(/Remaining £750 stays due Tue 8 Dec/);
  });

  it("reads a refusal that keeps Tuesday", () => {
    expect(pkg("No, sorry. We need payment on Tuesday as agreed.").intent).toBe("decline");
  });
});
