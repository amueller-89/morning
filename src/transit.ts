// Live check of a planned connection against VBB HAFAS (community API v6.vbb.transport.rest).
// For each transit leg: find the boarding stop, look at departures of that line around the
// planned time, and collect delay, cancellation and disruption remarks. No SLA: failures are reported, not guessed.

import type { Commute, Connection, Leg } from "./commute";
import { berlinTime } from "./time";

const API = "https://v6.vbb.transport.rest";

export interface LegStatus {
  line: string;
  stop: string;
  planned: string;
  delayMin: number | null; // null = no live data for this trip
  cancelled: boolean;
  remarks: string[];
}

export interface LiveCheck {
  legs: LegStatus[];
  severity: "ok" | "minor" | "major";
  checkedAt: string;
}

async function get(path: string): Promise<any> {
  const r = await fetch(API + path, { headers: { "User-Agent": "morning-briefing (private dashboard)" } });
  if (!r.ok) throw new Error(`VBB ${r.status}`);
  return r.json();
}

async function stopId(name: string): Promise<string | null> {
  const q = encodeURIComponent(name.replace(/\s*\(Berlin\)\s*$/, ""));
  const j = await get(`/locations?query=${q}&results=1&stops=true&addresses=false&poi=false`);
  return j?.[0]?.id ?? null;
}

const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();

async function checkLeg(date: string, leg: Leg): Promise<LegStatus> {
  const base: LegStatus = { line: leg.line ?? "?", stop: leg.from ?? "?", planned: leg.depart ?? "?", delayMin: null, cancelled: false, remarks: [] };
  if (!leg.from || !leg.depart || !leg.line) return base;
  const id = await stopId(leg.from);
  if (!id) return base;
  const when = new Date(berlinTime(date, leg.depart).getTime() - 5 * 60000).toISOString();
  const j = await get(`/stops/${id}/departures?when=${encodeURIComponent(when)}&duration=20&remarks=true&results=60`);
  const deps: any[] = j.departures ?? j ?? [];
  const mine = deps.filter((d) => norm(d.line?.name ?? "") === norm(leg.line!));
  if (!mine.length) return base;
  // The trip whose planned time is closest to ours.
  const target = berlinTime(date, leg.depart).getTime();
  mine.sort((a, b) => Math.abs(new Date(a.plannedWhen).getTime() - target) - Math.abs(new Date(b.plannedWhen).getTime() - target));
  const d = mine[0];
  const remarks = new Set<string>();
  for (const dep of mine)
    for (const r of dep.remarks ?? [])
      if (r.type === "warning" || r.type === "status") remarks.add((r.summary || r.text || "").trim());
  return {
    ...base,
    delayMin: typeof d.delay === "number" ? Math.round(d.delay / 60) : null,
    cancelled: !!d.cancelled,
    remarks: [...remarks].filter(Boolean).slice(0, 3),
  };
}

export async function liveCheck(date: string, c: Connection): Promise<LiveCheck> {
  const legs = await Promise.all(c.legs.filter((l) => l.mode === "TRANSIT").map((l) => checkLeg(date, l)));
  const worst = legs.reduce((a, l) => Math.max(a, l.cancelled ? 99 : l.delayMin ?? 0), 0);
  const hasRemarks = legs.some((l) => l.remarks.length);
  const severity = worst >= 10 || legs.some((l) => l.cancelled) ? "major" : worst >= 3 || hasRemarks ? "minor" : "ok";
  return { legs, severity, checkedAt: new Date().toISOString() };
}

export async function addLiveCheck(date: string, commute: Commute): Promise<void> {
  if (!commute.best) return;
  commute.live = await liveCheck(date, commute.best);
  if (commute.live.severity !== "major") return;
  // Best connection is badly hit: find the latest alternative that is not.
  for (const alt of commute.alternatives) {
    const chk = await liveCheck(date, alt).catch(() => null);
    if (chk && chk.severity !== "major") {
      commute.liveAlternative = { connection: alt, live: chk };
      return;
    }
  }
}
