// Assembles the briefing. Every source is fetched independently; a failing source is reported as
// unavailable and never replaced by guessed data.

import type { Env } from "./env";
import { googleAccessToken, ReconnectNeeded } from "./auth";
import { listCalendars, fetchEvents, onDate, dedupe, conflicts, type CalEvent } from "./calendar";
import { getWeather, type Weather } from "./weather";
import { planCommute, type Commute } from "./commute";
import { addLiveCheck } from "./transit";
import { buildMail, type MailSection } from "./mail";
import { schoolDay, upcoming, type SchoolDay, type Upcoming } from "./school";
import { addDays, berlinDate, berlinParts, berlinTime, weekdayOf } from "./time";

export type SourceState = { ok: true } | { ok: false; error: string };

export interface Briefing {
  version: 1;
  date: string; // the day this briefing is about
  generatedAt: string; // ISO
  kind: "evening" | "morning" | "manual";
  greetingName: string;
  weather: Weather | null;
  school: SchoolDay | null;
  commute: Commute | null;
  agenda: CalEvent[];
  conflicts: [string, string][];
  her: HerDay | null;
  comingUp: Upcoming[];
  freeDay: FreeDay | null;
  mail: MailSection | null;
  sources: Record<string, SourceState>;
  needsReconnect: boolean;
  missingCalendars: string[];
}

export interface HerDay {
  events: CalEvent[];
  away: CalEvent[]; // multi-day all-day entries: trips, absences
  evening: CalEvent[];
  empty: boolean; // no entries at all; explicitly not "free"
  sharedEvening: string | null; // overlap of no-entry evening windows
}

export interface FreeDay {
  firstEvent: { title: string; start: string } | null;
  longestFree: { from: string; to: string; minutes: number } | null;
  weekend: boolean;
  holiday: string | null;
}

function err(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function targetDate(now: Date, kind: Briefing["kind"]): string {
  const today = berlinDate(now);
  if (kind === "evening") return addDays(today, 1);
  if (kind === "morning") return today;
  return berlinParts(now).hour >= 18 ? addDays(today, 1) : today;
}

export async function buildBriefing(env: Env, kind: Briefing["kind"], now = new Date()): Promise<Briefing> {
  const date = targetDate(now, kind);
  const sources: Record<string, SourceState> = {};
  const b: Briefing = {
    version: 1,
    date,
    generatedAt: now.toISOString(),
    kind,
    greetingName: env.OWNER_NAME,
    weather: null,
    school: null,
    commute: null,
    agenda: [],
    conflicts: [],
    her: null,
    comingUp: [],
    freeDay: null,
    mail: null,
    sources,
    needsReconnect: false,
    missingCalendars: [],
  };

  // ---- Calendars ----
  let mine: CalEvent[] = [], her: CalEvent[] = [], school: CalEvent[] = [], holidays: CalEvent[] = [];
  try {
    const token = await googleAccessToken(env);
    const { calendars, missing } = await listCalendars(token, env.HER_CALENDAR_ID);
    b.missingCalendars = missing;
    const results = await Promise.allSettled(
      calendars.map((c) => fetchEvents(token, c, addDays(date, -1), addDays(date, c.role === "school" ? 9 : 2))),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        sources[`calendar:${calendars[i].summary}`] = { ok: false, error: err(r.reason) };
        return;
      }
      const evs = r.value;
      const role = calendars[i].role;
      if (role === "mine") mine.push(...evs);
      else if (role === "her") her.push(...evs);
      else if (role === "school") school.push(...evs);
      else holidays.push(...evs);
    });
    sources.calendar = { ok: true };
  } catch (e) {
    if (e instanceof ReconnectNeeded) b.needsReconnect = true;
    sources.calendar = { ok: false, error: err(e) };
  }

  // ---- School ----
  if (sources.calendar.ok) {
    b.school = schoolDay(date, school, holidays, mine);
    b.comingUp = upcoming(date, school);
  } else {
    // Without the calendar we can't see holidays or Kurzstunden; assume the regular timetable, and say so.
    b.school = schoolDay(date, [], [], []);
    if (b.school.teaching) b.school.flags.push("School calendar unavailable: assuming the regular timetable (holidays and Kurzstunden not checked).");
  }

  // ---- Agenda: my calendars + holidays + relevant school notices, deduped ----
  if (sources.calendar.ok) {
    const relevantSchool = (b.school?.notices ?? []).filter((n) => !/^unterricht\b/i.test(n.title));
    const lessons = b.school?.teaching ? b.school.lessons : [];
    const isLessonDup = (e: CalEvent) =>
      !e.allDay &&
      lessons.some((l) => {
        if (e.startLocal == null) return false;
        const sameStart = e.startLocal === l.start;
        const overlaps = e.startLocal < l.end && (e.endLocal ?? "") > l.start;
        const looksLikeLesson = /unterricht|bereitschaft|vertretung|stunde/i.test(e.title) || e.title.toLowerCase().includes(l.label.toLowerCase());
        return (sameStart && looksLikeLesson) || (overlaps && e.title.toLowerCase().includes(l.label.toLowerCase()));
      });
    const day = dedupe([...onDate(holidays, date), ...onDate(mine, date).filter((e) => !isLessonDup(e)), ...relevantSchool]);
    day.sort((x, y) => (x.allDay === y.allDay ? x.start.localeCompare(y.start) : x.allDay ? -1 : 1));
    b.agenda = day;
    b.conflicts = conflicts(onDate(mine, date)).map(([x, y]) => [x.title, y.title]);
    b.her = herDay(date, onDate(her, date), onDate(mine, date));
  }

  // ---- Commute (teaching days only) ----
  if (b.school?.teaching && b.school.arrival) {
    try {
      b.commute = await planCommute(env.MAPS_API_KEY, date, b.school.arrival, kind !== "evening");
      sources.commute = { ok: true };
      // A school event before the first lesson (e.g. Adventssingen 07:45): also plan for that.
      const early = b.school.notices
        .filter((n) => !n.allDay && n.startLocal && n.startLocal < b.school!.arrival! && n.startLocal >= "06:30")
        .sort((x, y) => x.startLocal!.localeCompare(y.startLocal!))[0];
      if (early?.startLocal) {
        const alt = await planCommute(env.MAPS_API_KEY, date, early.startLocal, kind !== "evening").catch(() => null);
        b.commute.early = { title: early.title, time: early.startLocal, leave: alt?.best?.leave ?? null, arrive: alt?.best?.arrive ?? null };
      }
      try {
        await addLiveCheck(date, b.commute);
        sources.transitLive = { ok: true };
      } catch (e) {
        sources.transitLive = { ok: false, error: err(e) };
        b.commute.basis = "planned";
      }
    } catch (e) {
      sources.commute = { ok: false, error: err(e) };
    }
  } else if (sources.calendar.ok) {
    b.freeDay = freeDay(date, b.agenda, holidays);
  }

  // ---- Weather (keyed to departure time if known, else 08:00) ----
  const keyTime = b.commute?.best?.leave ?? (b.school?.teaching && b.school.arrival ? shiftTime(b.school.arrival, -50) : "08:00");
  try {
    b.weather = await getWeather(date, keyTime);
    sources.weather = { ok: true };
  } catch (e) {
    sources.weather = { ok: false, error: err(e) };
  }

  // ---- Mail (last: triage gets the day's agenda as context) ----
  try {
    const token = await googleAccessToken(env);
    const ctx = [
      `Date: ${date}`,
      ...b.agenda.map((e) => `${e.allDay ? "all day" : e.startLocal} ${e.title}${e.location ? " @ " + e.location : ""}`),
      ...(b.school?.teaching ? [`Teaching day, arrive ${b.school.arrival}`] : []),
    ].join("\n");
    b.mail = await buildMail(env, token, ctx, kind !== "manual");
    sources.mail = { ok: true };
    if (!b.mail.triaged) sources.mailSummaries = { ok: false, error: "no Claude API key set; showing Gmail's own sorting" };
  } catch (e) {
    if (e instanceof ReconnectNeeded) b.needsReconnect = true;
    sources.mail = { ok: false, error: err(e) };
  }

  return b;
}

function shiftTime(t: string, min: number): string {
  const [h, m] = t.split(":").map(Number);
  const x = h * 60 + m + min;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

function herDay(date: string, hers: CalEvent[], mine: CalEvent[]): HerDay {
  const away = hers.filter((e) => e.allDay && e.multiDay);
  const timed = hers.filter((e) => !e.allDay);
  const evening = timed.filter((e) => (e.startLocal ?? "") >= "17:00" || (e.endLocal ?? "") > "18:00");
  const busyAfter18 = (evs: CalEvent[]) => evs.some((e) => !e.allDay && new Date(e.end) > berlinTime(date, "18:00"));
  let sharedEvening: string | null = null;
  if (!busyAfter18(hers) && !busyAfter18(mine) && hers.length > 0)
    sharedEvening = "Neither calendar has anything after 18:00";
  return { events: hers, away, evening, empty: hers.length === 0, sharedEvening };
}

function freeDay(date: string, agenda: CalEvent[], holidays: CalEvent[]): FreeDay {
  const wd = weekdayOf(date);
  const timed = agenda.filter((e) => !e.allDay).sort((a, b) => a.start.localeCompare(b.start));
  const first = timed[0] ?? null;
  // Longest gap between 08:00 and 22:00.
  let cursor = berlinTime(date, "08:00").getTime();
  const endDay = berlinTime(date, "22:00").getTime();
  let best: FreeDay["longestFree"] = null;
  const consider = (from: number, to: number) => {
    const minutes = Math.round((to - from) / 60000);
    if (minutes > 0 && (!best || minutes > best.minutes))
      best = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), minutes };
  };
  for (const e of timed) {
    const s = Math.max(new Date(e.start).getTime(), cursor);
    if (s > cursor) consider(cursor, Math.min(s, endDay));
    cursor = Math.max(cursor, new Date(e.end).getTime());
    if (cursor >= endDay) break;
  }
  if (cursor < endDay) consider(cursor, endDay);
  const holiday = onDate(holidays, date)[0]?.title ?? null;
  return {
    firstEvent: first ? { title: first.title, start: first.start } : null,
    longestFree: best,
    weekend: wd === 0 || wd === 6,
    holiday,
  };
}
