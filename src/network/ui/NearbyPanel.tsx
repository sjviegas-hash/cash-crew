"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FitGroup, NearbyBusiness } from "../domain/nearby";
import { api } from "./api";
import styles from "./network.module.css";

type Place = { name: string; lat: number; lon: number; note: string };
type NearbyResponse = {
  businesses: NearbyBusiness[];
  counts: Record<FitGroup, number>;
  total: number;
  groups: Record<FitGroup, { label: string; tier: number; why: string }>;
  grocer: Place;
  participant: Place & { id: string };
  meta: { source: string; authority: string; extractDate: string; licence: string; licenceUrl: string; attribution: string; selection: string; counts: { directory: number; withCoordinates: number; included: number } };
};
type Selection = number | "member" | null;

const COLORS: Record<FitGroup, string> = { pizza: "#b3261e", restaurant: "#121212", takeaway: "#9a5b0a", caterer: "#606060", pub: "#8c8c8c", hotel: "#c9c6bf" };
const W = 480;
const H = 360;
const CX = W / 2;
const CY = H / 2;
const PAD = 18;
const RADII = [1, 2, 3];

export function NearbyPanel({ onReview }: { onReview: () => void }) {
  const [group, setGroup] = useState<FitGroup | "all">("all");
  const [radius, setRadius] = useState(2);
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const rows = useRef(new Map<string, HTMLButtonElement | null>());

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ radius: String(radius) });
    if (group !== "all") q.set("group", group);
    api.nearby<NearbyResponse>(q.toString()).then((res) => {
      if (!cancelled && res.ok) setData(res.body);
    });
    return () => {
      cancelled = true;
    };
  }, [group, radius]);

  if (!data) return <p className={styles.skeleton}>Loading nearby businesses from the cached directory…</p>;

  const scale = (Math.min(CX, CY) - PAD) / radius;
  const project = (p: { lat: number; lon: number }) => ({
    x: CX + (p.lon - data.grocer.lon) * 111.32 * Math.cos((data.grocer.lat * Math.PI) / 180) * scale,
    y: CY - (p.lat - data.grocer.lat) * 110.574 * scale,
  });
  const select = (id: Selection, fromMap = false) => {
    setSelected(id);
    if (fromMap && id !== null) rows.current.get(String(id))?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const onKey = (e: KeyboardEvent, id: Selection) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select(id, true);
    }
  };
  const ordered = [...data.businesses].sort((a, b) => Number(a.fhrsId === selected) - Number(b.fhrsId === selected));
  const member = project(data.participant);
  const memberDistance = Math.hypot(member.x - CX, member.y - CY) / scale;
  const picked = data.businesses.find((b) => b.fhrsId === selected);
  const barKm = radius <= 1 ? 0.5 : 1;

  return (
    <div className={styles.section} style={{ marginTop: 16 }}>
      <div className={styles.sectionHead}>
        <div>
          <h2 className={styles.sectionTitle}>Nearby businesses</h2>
          <span className={styles.sectionHint}>
            {data.total} food businesses within {radius} km in the {data.meta.authority} directory · potential buyers for ripe vine tomatoes
          </span>
        </div>
        <div className={styles.buttonRow}>
          {RADII.map((r) => (
            <button key={r} className={`${styles.chip} ${radius === r ? styles.chipOn : ""}`} onClick={() => setRadius(r)} aria-pressed={radius === r}>
              {r} km
            </button>
          ))}
        </div>
      </div>
      <div className={styles.presets} role="group" aria-label="Filter by category">
        <button className={`${styles.chip} ${group === "all" ? styles.chipOn : ""}`} onClick={() => setGroup("all")} aria-pressed={group === "all"}>
          All
        </button>
        {(Object.keys(data.groups) as FitGroup[]).map((g) => (
          <button key={g} className={`${styles.chip} ${group === g ? styles.chipOn : ""}`} onClick={() => setGroup(g)} aria-pressed={group === g}>
            <span className={styles.swatch} style={{ background: COLORS[g] }} />
            {data.groups[g].label} · {data.counts[g]}
          </button>
        ))}
      </div>

      <div className={styles.nearbyLayout}>
        <div className={`${styles.card} ${styles.mapCard}`}>
          <svg viewBox={`0 0 ${W} ${H}`} className={styles.map} role="img" aria-label={`Map of potential matches within ${radius} km of ${data.grocer.name}`}>
            {[0.5, 1, 2, 3].filter((r) => r <= radius).map((r) => (
              <g key={r}>
                <circle cx={CX} cy={CY} r={r * scale} fill="none" stroke="#dcdad5" strokeDasharray="3 4" />
                <text x={CX + 4} y={CY - r * scale + 12} fontSize="10" fill="#8c8c8c">
                  {r} km
                </text>
              </g>
            ))}
            <line x1={CX} y1={PAD} x2={CX} y2={H - PAD} stroke="#efede9" />
            <line x1={PAD} y1={CY} x2={W - PAD} y2={CY} stroke="#efede9" />
            <g transform={`translate(${W - 26} 30)`} aria-hidden="true">
              <path d="M0 -12 L6 6 L0 2 L-6 6 Z" fill="#606060" />
              <text y="18" fontSize="10" textAnchor="middle" fill="#606060">
                N
              </text>
            </g>
            <g transform={`translate(${PAD} ${H - 16})`} aria-hidden="true">
              <line x1="0" y1="0" x2={barKm * scale} y2="0" stroke="#606060" strokeWidth="2" />
              <text x="0" y="-5" fontSize="10" fill="#606060">
                {barKm} km
              </text>
            </g>
            {ordered.map((b) => {
              const p = project(b);
              const on = b.fhrsId === selected;
              return (
                <g
                  key={b.fhrsId}
                  className={styles.mapDot}
                  role="button"
                  tabIndex={0}
                  aria-pressed={on}
                  aria-label={`${b.name}, ${b.category}, ${b.distanceKm.toFixed(1)} km, potential match`}
                  onClick={() => select(b.fhrsId, true)}
                  onKeyDown={(e) => onKey(e, b.fhrsId)}
                >
                  <title>{`${b.name} · ${b.category} · ${b.distanceKm.toFixed(1)} km`}</title>
                  <circle cx={p.x} cy={p.y} r={on ? 8 : 5} fill={COLORS[b.group]} fillOpacity={on ? 1 : 0.8} stroke={on ? "#121212" : "white"} strokeWidth={on ? 2.5 : 1} />
                  {on && (
                    <text x={p.x + 10} y={p.y - 10} fontSize="12" fontWeight="600" fill="#121212" stroke="white" strokeWidth="3" paintOrder="stroke">
                      {b.name}
                    </text>
                  )}
                </g>
              );
            })}
            <g
              className={styles.mapDot}
              role="button"
              tabIndex={0}
              aria-pressed={selected === "member"}
              aria-label={`${data.participant.name}, fictional network member`}
              onClick={() => select("member", true)}
              onKeyDown={(e) => onKey(e, "member")}
            >
              <title>{`${data.participant.name} · fictional network member`}</title>
              <rect x={member.x - 7} y={member.y - 7} width="14" height="14" transform={`rotate(45 ${member.x} ${member.y})`} fill="#b3261e" stroke={selected === "member" ? "#121212" : "white"} strokeWidth={selected === "member" ? 2.5 : 1.5} />
              {selected === "member" && (
                <text x={member.x + 12} y={member.y + 4} fontSize="12" fontWeight="600" fill="#121212" stroke="white" strokeWidth="3" paintOrder="stroke">
                  {data.participant.name} (fictional)
                </text>
              )}
            </g>
            <g aria-hidden="true">
              <rect x={CX - 7} y={CY - 7} width="14" height="14" rx="2" fill="#121212" stroke="white" strokeWidth="2" />
              <text x={CX + 11} y={CY + 18} fontSize="11" fontWeight="600" fill="#121212" stroke="white" strokeWidth="3" paintOrder="stroke">
                You · {data.grocer.name}
              </text>
            </g>
          </svg>
          <div className={styles.legend}>
            <span>
              <span className={styles.swatch} style={{ background: "#121212", borderRadius: 2 }} />
              You (fictional, approximate location)
            </span>
            <span>
              <span className={styles.swatch} style={{ background: "#b3261e", borderRadius: 2, transform: "rotate(45deg)" }} />
              Network member (fictional)
            </span>
            {(Object.keys(data.groups) as FitGroup[]).map((g) => (
              <span key={g}>
                <span className={styles.swatch} style={{ background: COLORS[g] }} />
                {data.groups[g].label}
              </span>
            ))}
          </div>
          {picked && (
            <div className={styles.small} style={{ marginTop: 8 }}>
              <strong>{picked.name}</strong> · {picked.category} · {picked.postcode ?? "no postcode"} · {picked.distanceKm.toFixed(1)} km · FHRS ID {picked.fhrsId}
              <div className={styles.sub}>{picked.why} Not on the network yet: no stated need, so not eligible for an offer.</div>
            </div>
          )}
          <p className={styles.attribution}>
            Schematic map from directory coordinates; no street tiles, so it works offline. {data.meta.attribution}{" "}
            <a href={data.meta.licenceUrl} target="_blank" rel="noreferrer">
              Licence
            </a>
            . Cached snapshot of all {data.meta.counts.directory} establishments; shown: {data.meta.selection.toLowerCase()}.
          </p>
        </div>

        <div className={styles.list} role="list" aria-label="Ranked potential matches">
          <button
            ref={(el) => {
              rows.current.set("member", el);
            }}
            className={`${styles.listRow} ${styles.memberRow} ${selected === "member" ? styles.listRowActive : ""}`}
            onClick={() => select("member")}
            aria-pressed={selected === "member"}
          >
            <span className={styles.rank}>★</span>
            <span>
              <strong>{data.participant.name}</strong>
              <div className={styles.sub}>Pizza restaurant · network member (fictional) · needs 40 kg ripe vine tomatoes today</div>
            </span>
            <span className={styles.tags} style={{ margin: 0 }}>
              <span className={`${styles.tag} ${styles["tag-good"]}`}>Best match</span>
              <span className={styles.sub}>{memberDistance.toFixed(1)} km</span>
            </span>
          </button>
          {selected === "member" && (
            <div className={styles.buttonRow} style={{ padding: "0 4px" }}>
              <button className={styles.button} onClick={onReview}>
                Review match
              </button>
            </div>
          )}
          {data.businesses.map((b, idx) => (
            <button
              key={b.fhrsId}
              ref={(el) => {
                rows.current.set(String(b.fhrsId), el);
              }}
              className={`${styles.listRow} ${selected === b.fhrsId ? styles.listRowActive : ""}`}
              onClick={() => select(b.fhrsId)}
              aria-pressed={selected === b.fhrsId}
            >
              <span className={styles.rank}>{idx + 1}</span>
              <span>
                <strong>{b.name}</strong>
                <div className={styles.sub}>
                  <span className={styles.swatch} style={{ background: COLORS[b.group] }} />
                  {b.category}
                  {b.postcode ? ` · ${b.postcode}` : ""}
                </div>
              </span>
              <span className={styles.tags} style={{ margin: 0, justifyContent: "flex-end" }}>
                <span className={styles.potential}>Potential match</span>
                <span className={styles.sub}>{b.distanceKm.toFixed(1)} km</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
