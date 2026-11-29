import { describe, expect, it } from "vitest";
import { buildBriefing } from "./briefing";
import { book, event, packagingAgreed, riversideCounter } from "./test-helpers";

const recs = (events = [] as Parameters<typeof buildBriefing>[0]["events"], now = "2026-12-04T08:00:00Z") => buildBriefing({ book, events, now }).recommendations;

describe("ready-to-send messages for each ask", () => {
  it("drafts the Riverside and Cherwell asks from the plan's terms", () => {
    const all = recs();
    expect(all.find((r) => r.caseId === "collect-riverside" && r.role === "primary")?.draft).toBe(
      "Hi Riverside Café team,\n\nCould you include £1,800 of invoice RIV-1042 in your Monday payment run (Mon 7 Dec)? The remaining £2,700 would stay due on Wed 9 Dec as invoiced.\n\nThank you,\nFennel & Fig Grocers",
    );
    expect(all.find((r) => r.caseId === "extend-packaging")?.draft).toMatch(/Could we move payment of bill PKG-209 \(£1,500\) from Tue 8 Dec to Fri 11 Dec\?/);
  });

  it("drafts follow-ups for late invoices and a reply to accept a counteroffer", () => {
    expect(recs().find((r) => r.sourceId === "OCK-221")?.draft).toMatch(/Please find PO CK-5531 together with invoice OCK-221 attached\. Could you confirm when invoice OCK-221 \(£1,200\) will be paid\?/);
    expect(recs().find((r) => r.sourceId === "SBS-061")?.draft).toMatch(/invoice SBS-061 \(£240\) was due on Wed 25 Nov\. Is anything holding it up/);
    const live = recs([event(), packagingAgreed, riversideCounter], "2026-12-04T09:10:00Z").find((r) => r.role === "live");
    expect(live?.draft).toMatch(/Thanks, £1,000 of RIV-1042 on Mon 7 Dec works for us\./);
  });
});
