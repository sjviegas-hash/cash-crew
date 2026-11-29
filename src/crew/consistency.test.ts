import { describe, expect, it } from "vitest";
import { runCashflowAgent } from "@/cash/agents/cashflow";
import { foldCases } from "@/cash/deals";
import { outstandingMinor, settledMinor } from "@/cash/book";
import { FRIDAY_BOOK as book } from "@/cash/fixtures/friday-grocer";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { CREW, crewParty } from "./registry";

/** The network's case definitions must agree with the cash engine, which owns the numbers. */
describe("network cases match the cash engine", () => {
  const plan = runCashflowAgent({ book, bankLines: book.bankLines, now: book.asOf, cases: foldCases(book, [], book.bankLines) });

  it.each(CASE_IDS)("%s", (caseId) => {
    const def = CASES[caseId];
    expect(def.counterparty.name).toBe(crewParty(def.counterparty.id).name);
    const source = [...book.receivables, ...book.payables].find((x) => x.id === def.source.id)!;
    expect(source.counterpartyId).toBe(def.counterparty.id);
    expect(def.source.totalMinor).toBe(source.amountMinor);
    expect(def.source.settledMinor).toBe(settledMinor(book, source.id, book.bankLines));
    expect(def.outstandingMinor).toBe(outstandingMinor(book, source.id, book.bankLines));
    const step = plan.steps.find((s) => s.candidate.caseId === caseId)!;
    expect(def.ask).toEqual({ amountMinor: step.amountMinor, effectiveDate: step.candidate.toDate });
    expect(Date.parse(def.actBy.at)).toBe(Date.parse(step.candidate.actBy));
  });

  it("every ledger counterparty is in the crew directory", () => {
    const ids = new Set(CREW.map((p) => p.id));
    for (const x of [...book.receivables, ...book.payables]) {
      if (!["paystream", "staff-payroll"].includes(x.counterpartyId)) expect(ids.has(x.counterpartyId)).toBe(true);
    }
  });
});
