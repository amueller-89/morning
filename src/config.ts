// Static personal configuration. Everything here comes from the product spec.

export const HOME = {
  address: "Müllerstraße 130, 13349 Berlin",
  lat: 52.5503,
  lon: 13.3541,
};

export const SCHOOL = {
  name: "Graues Kloster",
  address: "Evangelisches Gymnasium zum Grauen Kloster, Salzbrunner Straße 41-47, 14193 Berlin",
};

/** Required arrival at school, by weekday (1 = Monday). */
export const ARRIVAL: Record<number, string> = { 1: "08:00", 4: "08:30" };

/** Minimum acceptable buffer between arrival and deadline, in minutes. */
export const MIN_MARGIN_MIN = 3;

export const PERIODS_REGULAR: Record<number, [string, string]> = {
  1: ["08:00", "08:45"],
  2: ["08:55", "09:40"],
  3: ["09:45", "10:30"],
  4: ["10:45", "11:30"],
  5: ["11:35", "12:20"],
};

export const PERIODS_SHORT: Record<number, [string, string]> = {
  1: ["08:00", "08:30"],
  2: ["08:40", "09:10"],
  3: ["09:15", "09:45"],
  4: ["10:00", "10:30"],
  5: ["10:35", "11:05"],
};

export interface Lesson {
  periods: number[];
  label: string;
  kind: "duty" | "class";
}

export const TIMETABLE: Record<number, Lesson[]> = {
  1: [
    { periods: [1], label: "Bereitschaftsdienst", kind: "duty" },
    { periods: [2, 3], label: "UIIIb", kind: "class" },
    { periods: [4, 5], label: "OIIIa", kind: "class" },
  ],
  4: [
    { periods: [2, 3], label: "OIIIa", kind: "class" },
    { periods: [4, 5], label: "UIIIb", kind: "class" },
  ],
};

/** Calendar names (summary in calendarList) we read, besides primary. Matched case-insensitively. */
export const MY_CALENDARS = ["Familie", "Red Eagles Vorstand"];
export const SCHOOL_CALENDAR = "Schulweiter Kalender";
