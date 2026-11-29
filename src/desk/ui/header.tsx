"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDay, londonDate, londonTime, type Instant } from "@/cash/time";

export const SECTION_IDS = ["home", "assets", "liabilities"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
const LABEL: Record<SectionId, string> = { home: "Home", assets: "Assets", liabilities: "Liabilities" };

/** Which section is under the sticky header. */
function useActiveSection(): SectionId {
  const [active, setActive] = useState<SectionId>("home");
  useEffect(() => {
    const onScroll = () => {
      const offset = 96;
      let current: SectionId = "home";
      for (const id of SECTION_IDS) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top - offset <= 0) current = id;
      }
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) current = SECTION_IDS[SECTION_IDS.length - 1];
      setActive(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return active;
}

export function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function Header(props: { business: string; now: Instant; live: boolean; bankMinor: number; counts: Record<"assets" | "liabilities", number> }) {
  const active = useActiveSection();
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex w-full max-w-[1280px] items-center gap-4 px-4 md:px-8">
        <span className="py-3 text-sm font-semibold">Cash Crew</span>
        <nav aria-label="Sections" className="flex items-center gap-1">
          {SECTION_IDS.map((id) => (
            <a
              key={id}
              href={`#${id}`}
              onClick={(e) => {
                e.preventDefault();
                scrollToSection(id);
                history.replaceState(null, "", `#${id}`);
              }}
              aria-current={active === id ? "true" : undefined}
              className={cn(
                "-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-3 text-sm transition-colors",
                active === id ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {LABEL[id]}
              {id !== "home" && props.counts[id] > 0 && <span className="rounded-full bg-foreground px-1.5 text-[11px] leading-5 text-background tabular-nums">{props.counts[id]}</span>}
            </a>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-5 text-sm sm:flex">
          <div className="text-right leading-tight">
            <div className="font-medium">{props.business}</div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {formatDay(londonDate(props.now))} · {londonTime(props.now)}
              {props.live ? "" : " (paused)"}
            </div>
          </div>
          <div className="text-right leading-tight">
            <div className="text-xs text-muted-foreground">In the bank</div>
            <div className="font-medium tabular-nums">{formatGBP(props.bankMinor)}</div>
          </div>
        </div>
      </div>
    </header>
  );
}
