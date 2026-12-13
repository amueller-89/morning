// School-day logic: teaching day?, Kurzstunden, lesson times, relevant school calendar notices.

import { ARRIVAL, PERIODS_REGULAR, PERIODS_SHORT, TIMETABLE } from "./config";
import type { CalEvent } from "./calendar";
import { onDate } from "./calendar";
import { addDays, weekdayOf } from "./time";

export interface LessonSlot {
  label: string;
  kind: "duty" | "class";
  periods: string; // "2.–3. Stunde"
  start: string;
  end: string;
  note: string | null; // e.g. affected by an excursion
}

export interface SchoolDay {
  teaching: boolean;
  reason: string | null; // why not teaching, if a weekday that normally has lessons
  short: boolean; // Kurzstundenplan
  arrival: string | null; // required arrival HH:MM
  lessons: LessonSlot[];
  notices: CalEvent[]; // school calendar entries on this day
  flags: string[]; // ambiguous things for the user to check
}

export interface Upcoming {
  date: string;
  title: string;
  tag: string; // Kurzstunden, Ferien, Konferenz, ...
  link: string | null;
}

const RX = {
  short: /kurzstunde|kurzstd/i,
  noSchool: /ferien|unterrichtsfrei|schulfrei|beweglicher ferientag|studientag|pr[äa]sentationstag/i,
  cancelled: /entf[äa]llt|ausfall|f[äa]llt aus/i,
  conference: /konferenz|dienstbesprechung|gesamtkonferenz|fachkonferenz|zeugniskonferenz|klassenkonferenz/i,
  exam: /pr[üu]fung|klausur|abitur|msa|mündlich/i,
  trip: /exkursion|ausflug|fahrt|wandertag|praktikum|klassenfahrt|studienfahrt/i,
  deadline: /frist|abgabe|deadline|noteneingabe|notenschluss|zeugnis/i,
  event: /elternabend|sprechtag|elternsprechtag|tag der offenen|konzert|gottesdienst|singen|feier|sportfest/i,
};

const MY_CLASSES = ["UIIIb", "OIIIa"];

function mentionsMyClass(ev: CalEvent): string | null {
  const t = `${ev.title} ${ev.description ?? ""}`;
  for (const c of MY_CLASSES) if (new RegExp(`\\b${c}\\b`, "i").test(t)) return c;
  // Also catch grade-level phrasing (classic Gymnasium naming: Untertertia = Klasse 8, Obertertia = Klasse 9).
  if (/\bUIII\b|\bklasse(n)?\s*8\b|\bjg\.?\s*8\b/i.test(t)) return "UIIIb";
  if (/\bOIII\b|\bklasse(n)?\s*9\b|\bjg\.?\s*9\b/i.test(t)) return "OIIIa";
  return null;
}

export function tagFor(ev: CalEvent): string | null {
  const t = `${ev.title} ${ev.description ?? ""}`;
  if (RX.short.test(t)) return "Kurzstunden";
  if (RX.noSchool.test(ev.title)) return "Unterrichtsfrei";
  if (RX.cancelled.test(t)) return "Ausfall";
  if (RX.conference.test(t)) return "Konferenz";
  if (RX.exam.test(t)) return "Prüfung";
  if (RX.trip.test(t)) return "Exkursion";
  if (RX.deadline.test(t)) return "Frist";
  if (RX.event.test(t)) return "Termin";
  if (mentionsMyClass(ev)) return "Meine Klasse";
  return null;
}

export function schoolDay(date: string, school: CalEvent[], holidays: CalEvent[], mine: CalEvent[]): SchoolDay {
  const wd = weekdayOf(date);
  const notices = onDate(school, date);
  const flags: string[] = [];
  const base = TIMETABLE[wd];
  const result: SchoolDay = { teaching: false, reason: null, short: false, arrival: null, lessons: [], notices, flags };
  if (!base) return result;

  const holiday = onDate(holidays, date)[0];
  if (holiday) return { ...result, reason: `Feiertag: ${holiday.title}` };
  const free = notices.find((n) => RX.noSchool.test(n.title));
  if (free) return { ...result, reason: free.title };

  result.short = notices.some((n) => RX.short.test(`${n.title} ${n.description ?? ""}`));
  const P = result.short ? PERIODS_SHORT : PERIODS_REGULAR;

  for (const l of base) {
    const first = l.periods[0];
    const last = l.periods[l.periods.length - 1];
    const periods = l.periods.length > 1 ? `${first}.–${last}. Stunde` : `${first}. Stunde`;
    let note: string | null = null;
    if (l.kind === "class") {
      const hit = notices.find((n) => mentionsMyClass(n) === l.label && (RX.trip.test(n.title) || RX.cancelled.test(n.title) || RX.exam.test(n.title)));
      if (hit) note = hit.title;
    }
    result.lessons.push({ label: l.label, kind: l.kind, periods, start: P[first][0], end: P[last][1], note });
  }

  // If every class is affected, something is off; flag rather than guess.
  if (result.lessons.filter((l) => l.kind === "class").every((l) => l.note))
    flags.push("Both classes affected by school calendar entries; check whether you still need to come in.");

  // Generic recurring "Unterricht" entries in my own calendars are superseded by the computed timetable.
  const generic = mine.filter((e) => /^unterricht\b/i.test(e.title) && onDate([e], date).length);
  if (generic.length && result.short) flags.push("Your calendar's 'Unterricht' entries use regular times; Kurzstunden apply today.");

  result.teaching = true;
  result.arrival = ARRIVAL[wd] ?? null;
  return result;
}

export function upcoming(fromDate: string, school: CalEvent[], days = 7): Upcoming[] {
  const out: Upcoming[] = [];
  const end = addDays(fromDate, days);
  for (const ev of school) {
    const d = ev.allDay ? ev.start : ev.start.slice(0, 10);
    if (d <= fromDate || d > end) continue;
    const tag = tagFor(ev);
    if (!tag) continue;
    out.push({ date: d, title: ev.title, tag, link: ev.link });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
