import type { Metadata } from "next";
import { Hedvig_Letters_Serif } from "next/font/google";
import { Suspense } from "react";
import NetworkApp from "@/network/ui/NetworkApp";

/** Same headline face as the Today screen; self-hosted by next/font, so it works offline. */
const serif = Hedvig_Letters_Serif({ variable: "--font-hedvig-serif", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: "Cash Crew · Network",
  description: "Counterparty negotiations, nearby businesses and shared stock for an Oxford grocer",
};

/** /network?case=collect-riverside | extend-packaging, or ?view=nearby | group-buying | stock-iou */
export default function NetworkPage() {
  return (
    <div className={serif.variable} style={{ display: "contents" }}>
      <Suspense fallback={<p style={{ padding: 32 }}>Loading the network…</p>}>
        <NetworkApp />
      </Suspense>
    </div>
  );
}
