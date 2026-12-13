// Google Calendar, read-only. Includes hidden calendars (showHidden), which covers "Schulweiter Kalender".

import { MY_CALENDARS, SCHOOL_CALENDAR } from "./config";
import { berlinTime, addDays, hhmm, berlinDate } from "./time";

export type CalRole = "mine" | "her" | "school" | "holiday";

export interface CalEvent {
  id: string;
  calendar: string;
  role: CalRole;
  title: string;
  allDay: boolean;
  start: string; // ISO instant, or YYYY-MM-DD for all-day
  end: string;
  startLocal: string | null; // "HH:MM" Berlin, null for all-day
  endLocal: string | null;
  location: string | null;
  description: string | null;
  link: string | null;
  status: string;
  multiDay: boolean;
}

interface CalInfo {
  id: string;
  summary: string;
  role: CalRole;
}

async function gget(token: string, url: string): Promise<any> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Calendar API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export async function listCalendars(token: string, herId: string): Promise<{ calendars: CalInfo[]; missing: string[] }> {
  const items: any[] = [];
  let pageToken = "";
  do {
    const u = `https://www.googleapis.com/calendar/v3/users/me/calendarList?showHidden=true&maxResults=250${pageToken ? "&pageToken=" + pageToken : ""}`;
    const j = await gget(token, u);
    items.push(...j.items);
    pageToken = j.nextPageToken ?? "";
  } while (pageToken);

  const calendars: CalInfo[] = [];
  const norm = (s: string) => s.trim().toLowerCase();
  for (const c of items) {
    const name = c.summaryOverride ?? c.summary ?? c.id;
    if (c.primary) calendars.push({ id: c.id, summary: "Primary", role: "mine" });
    else if (norm(c.id) === norm(herId)) calendars.push({ id: c.id, summary: name, role: "her" });
    else if (norm(name) === norm(SCHOOL_CALENDAR) || norm(c.summary ?? "") === norm(SCHOOL_CALENDAR))
      calendars.push({ id: c.id, summary: SCHOOL_CALENDAR, role: "school" });
    else if (MY_CALENDARS.some((m) => norm(m) === norm(name) || norm(m) === norm(c.summary ?? "")))
      calendars.push({ id: c.id, summary: name, role: "mine" });
    else if (/#holiday@group\.v\.calendar\.google\.com$/.test(c.id) && /german|de/i.test(c.id))
      calendars.push({ id: c.id, summary: name, role: "holiday" });
  }
  // German holidays calendar may not be subscribed; read the public one anyway.
  if (!calendars.some((c) => c.role === "holiday"))
    calendars.push({ id: "de.german#holiday@group.v.calendar.google.com", summary: "Feiertage", role: "holiday" });

  const missing: string[] = [];
  if (!calendars.some((c) => c.role === "school")) missing.push(SCHOOL_CALENDAR);
  if (!calendars.some((c) => c.role === "her")) missing.push("Her calendar");
  for (const m of MY_CALENDARS) if (!calendars.some((c) => norm(c.summary) === norm(m))) missing.push(m);
  return { calendars, missing };
}

export async function fetchEvents(token: string, cal: CalInfo, fromDate: string, toDateExcl: string): Promise<CalEvent[]> {
  const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events`);
  u.searchParams.set("timeMin", berlinTime(fromDate, "00:00").toISOString());
  u.searchParams.set("timeMax", berlinTime(toDateExcl, "00:00").toISOString());
  u.searchParams.set("singleEvents", "true");
  u.searchParams.set("orderBy", "startTime");
  u.searchParams.set("maxResults", "250");
  u.searchParams.set("timeZone", "Europe/Berlin");
  const j = await gget(token, u.toString());
  return (j.items ?? [])
    .filter((e: any) => e.status !== "cancelled")
    .map((e: any): CalEvent => {
      const allDay = !!e.start?.date;
      const start = allDay ? e.start.date : e.start.dateTime;
      const end = allDay ? e.end.date : e.end.dateTime;
      const multiDay = allDay ? addDays(start, 1) < end : berlinDate(new Date(start)) !== berlinDate(new Date(end));
      return {
        id: e.id,
        calendar: cal.summary,
        role: cal.role,
        title: e.summary ?? "(no title)",
        allDay,
        start,
        end,
        startLocal: allDay ? null : hhmm(new Date(start)),
        endLocal: allDay ? null : hhmm(new Date(end)),
        location: e.location ?? null,
        description: e.description ? stripHtml(e.description).slice(0, 600) : null,
        link: e.htmlLink ?? null,
        status: e.status,
        multiDay,
      };
    });
}

/** Events on a given Berlin date (overlapping it). */
export function onDate(events: CalEvent[], date: string): CalEvent[] {
  const s = berlinTime(date, "00:00").getTime();
  const e = berlinTime(addDays(date, 1), "00:00").getTime();
  return events.filter((ev) => {
    if (ev.allDay) return ev.start <= date && ev.end > date;
    return new Date(ev.start).getTime() < e && new Date(ev.end).getTime() > s;
  });
}

/** Merge events that appear in several calendars (same normalized title + same start). */
export function dedupe(events: CalEvent[]): CalEvent[] {
  const seen = new Map<string, CalEvent>();
  for (const ev of events) {
    const key = ev.title.trim().toLowerCase().replace(/\s+/g, " ") + "|" + (ev.allDay ? ev.start : new Date(ev.start).getTime());
    if (!seen.has(key)) seen.set(key, ev);
  }
  return [...seen.values()];
}

/** Pairs of overlapping timed events. */
export function conflicts(events: CalEvent[]): [CalEvent, CalEvent][] {
  const timed = events.filter((e) => !e.allDay).sort((a, b) => a.start.localeCompare(b.start));
  const out: [CalEvent, CalEvent][] = [];
  for (let i = 0; i < timed.length; i++)
    for (let j = i + 1; j < timed.length; j++) {
      if (new Date(timed[j].start) >= new Date(timed[i].end)) break;
      out.push([timed[i], timed[j]]);
    }
  return out;
}

function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}
