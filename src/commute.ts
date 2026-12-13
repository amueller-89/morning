// Door-to-door transit routing via Google Routes API with an arrival deadline.

import { HOME, MIN_MARGIN_MIN, SCHOOL } from "./config";
import { berlinTime, hhmm } from "./time";
import type { LiveCheck } from "./transit";

export interface Leg {
  mode: "WALK" | "TRANSIT";
  minutes: number;
  line?: string; // "U9", "S41", "M27"
  vehicle?: string; // SUBWAY, RAIL, BUS, TRAM, ...
  color?: string;
  from?: string;
  to?: string;
  depart?: string; // HH:MM
  arrive?: string;
  headsign?: string;
  stops?: number;
}

export interface Connection {
  leave: string; // HH:MM, latest time to leave the front door
  arrive: string; // HH:MM at school entrance
  marginMin: number; // minutes before the deadline
  minutes: number;
  firstStop: string | null;
  firstDepart: string | null;
  legs: Leg[];
  transfers: number;
}

export interface Commute {
  deadline: string;
  best: Connection | null;
  alternatives: Connection[];
  mapsUrl: string;
  basis: "planned" | "live-checked";
  live?: LiveCheck;
  early?: { title: string; time: string; leave: string | null; arrive: string | null }; // earlier school event than first lesson
  liveAlternative?: { connection: Connection; live: LiveCheck };
}

const FIELD_MASK = [
  "routes.duration",
  "routes.legs.steps.travelMode",
  "routes.legs.steps.staticDuration",
  "routes.legs.steps.transitDetails",
].join(",");

function secs(d: string | undefined): number {
  return d ? parseInt(d.replace("s", ""), 10) : 0;
}

async function query(apiKey: string, arrival: Date): Promise<Connection[]> {
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELD_MASK },
    body: JSON.stringify({
      origin: { address: HOME.address },
      destination: { address: SCHOOL.address },
      travelMode: "TRANSIT",
      arrivalTime: arrival.toISOString(),
      computeAlternativeRoutes: true,
      languageCode: "de-DE",
      regionCode: "de",
    }),
  });
  if (!r.ok) throw new Error(`Routes API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as any;
  return (j.routes ?? []).map(parseRoute).filter((c: Connection | null): c is Connection => !!c);
}

function parseRoute(route: any): Connection | null {
  const steps: any[] = route.legs?.flatMap((l: any) => l.steps ?? []) ?? [];
  // Collapse consecutive walking steps into one leg.
  const legs: Leg[] = [];
  for (const s of steps) {
    if (s.travelMode === "TRANSIT" && s.transitDetails) {
      const t = s.transitDetails;
      const line = t.transitLine ?? {};
      legs.push({
        mode: "TRANSIT",
        minutes: Math.round(secs(s.staticDuration) / 60),
        line: line.nameShort ?? line.name,
        vehicle: line.vehicle?.type,
        color: line.color,
        from: t.stopDetails?.departureStop?.name,
        to: t.stopDetails?.arrivalStop?.name,
        depart: t.stopDetails?.departureTime ? hhmm(new Date(t.stopDetails.departureTime)) : undefined,
        arrive: t.stopDetails?.arrivalTime ? hhmm(new Date(t.stopDetails.arrivalTime)) : undefined,
        headsign: t.headsign,
        stops: t.stopCount,
      });
    } else {
      const last = legs[legs.length - 1];
      const m = secs(s.staticDuration) / 60;
      if (last?.mode === "WALK") last.minutes += m;
      else legs.push({ mode: "WALK", minutes: m });
    }
  }
  for (const l of legs) if (l.mode === "WALK") l.minutes = Math.max(1, Math.round(l.minutes));

  const transit = legs.filter((l) => l.mode === "TRANSIT");
  if (!transit.length) return null; // walking-only "route": not useful here
  const t0 = steps.find((s) => s.travelMode === "TRANSIT")!.transitDetails.stopDetails;
  const tN = [...steps].reverse().find((s) => s.travelMode === "TRANSIT")!.transitDetails.stopDetails;
  const firstIdx = legs.indexOf(transit[0]);
  const lastIdx = legs.indexOf(transit[transit.length - 1]);
  const walkBefore = legs.slice(0, firstIdx).reduce((a, l) => a + l.minutes, 0);
  const walkAfter = legs.slice(lastIdx + 1).reduce((a, l) => a + l.minutes, 0);
  const leave = new Date(new Date(t0.departureTime).getTime() - walkBefore * 60000);
  const arrive = new Date(new Date(tN.arrivalTime).getTime() + walkAfter * 60000);
  return {
    leave: hhmm(leave),
    arrive: hhmm(arrive),
    marginMin: 0, // set by caller
    minutes: Math.round((arrive.getTime() - leave.getTime()) / 60000),
    firstStop: transit[0].from ?? null,
    firstDepart: transit[0].depart ?? null,
    legs,
    transfers: transit.length - 1,
    // keep instants for sorting
    ...({ _leave: leave.getTime(), _arrive: arrive.getTime() } as any),
  };
}

export async function planCommute(apiKey: string, date: string, deadline: string, live: boolean): Promise<Commute> {
  const dl = berlinTime(date, deadline);
  const [a, b] = await Promise.all([query(apiKey, dl), query(apiKey, new Date(dl.getTime() - 15 * 60000))]);
  const all = [...a, ...b];
  // Unique by leave time + line sequence.
  const uniq = new Map<string, Connection>();
  for (const c of all) {
    c.marginMin = Math.round((dl.getTime() - (c as any)._arrive) / 60000);
    const key = c.leave + "|" + c.legs.filter((l) => l.mode === "TRANSIT").map((l) => l.line).join(">");
    if (c.marginMin >= 0) uniq.set(key, c);
  }
  // Latest departure first.
  const sorted = [...uniq.values()].sort((x, y) => (y as any)._leave - (x as any)._leave);
  // Best: latest departure that still leaves the minimum margin. Too-tight ones are shown as alternatives, not as the recommendation.
  const best = sorted.find((c) => c.marginMin >= MIN_MARGIN_MIN) ?? sorted[0] ?? null;
  const alternatives = sorted.filter((c) => c !== best).slice(0, 3);
  for (const c of sorted) {
    delete (c as any)._leave;
    delete (c as any)._arrive;
  }
  const mapsUrl =
    "https://www.google.com/maps/dir/?api=1&travelmode=transit" +
    `&origin=${encodeURIComponent(HOME.address)}&destination=${encodeURIComponent(SCHOOL.address)}`;
  return { deadline, best, alternatives, mapsUrl, basis: live ? "live-checked" : "planned" };
}
