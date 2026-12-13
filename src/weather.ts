// Open-Meteo forecast + Bright Sky (DWD) warnings. Both free, no key.

import { HOME } from "./config";
import { addDays, berlinTime } from "./time";

export interface Weather {
  icon: string; // key for a frontend illustration
  summary: string;
  tempAt: { time: string; temp: number } | null;
  min: number;
  max: number;
  precip: { probMax: number; window: string | null; sum: number; snow: boolean };
  warnings: { headline: string; severity: string; from: string; to: string }[];
  tips: string[];
  hourly: { h: number; t: number; p: number; mm: number; snow: boolean }[]; // 06-23 local
}

// WMO weather codes -> icon key + German-ish short label in English.
function codeInfo(code: number): { icon: string; label: string } {
  if (code === 0) return { icon: "clear", label: "Clear" };
  if (code <= 2) return { icon: "partly", label: "Partly cloudy" };
  if (code === 3) return { icon: "cloudy", label: "Overcast" };
  if (code === 45 || code === 48) return { icon: "fog", label: "Fog" };
  if (code >= 51 && code <= 57) return { icon: "rain", label: code >= 56 ? "Freezing drizzle" : "Drizzle" };
  if (code >= 61 && code <= 67) return { icon: "rain", label: code >= 66 ? "Freezing rain" : "Rain" };
  if (code >= 71 && code <= 77) return { icon: "snow", label: "Snow" };
  if (code >= 80 && code <= 82) return { icon: "rain", label: "Showers" };
  if (code >= 85 && code <= 86) return { icon: "snow", label: "Snow showers" };
  if (code >= 95) return { icon: "storm", label: "Thunderstorms" };
  return { icon: "cloudy", label: "Cloudy" };
}

export async function getWeather(date: string, keyTime: string | null): Promise<Weather> {
  const u = new URL("https://api.open-meteo.com/v1/forecast");
  u.searchParams.set("latitude", String(HOME.lat));
  u.searchParams.set("longitude", String(HOME.lon));
  u.searchParams.set("timezone", "Europe/Berlin");
  u.searchParams.set("start_date", date);
  u.searchParams.set("end_date", date);
  u.searchParams.set("hourly", "temperature_2m,apparent_temperature,precipitation_probability,precipitation,snowfall,weather_code");
  u.searchParams.set("daily", "temperature_2m_min,temperature_2m_max,weather_code,precipitation_sum,snowfall_sum,wind_gusts_10m_max");
  const r = await fetch(u.toString());
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = (await r.json()) as any;
  const h = j.hourly;
  const idx = (t: string) => h.time.findIndex((x: string) => x.endsWith("T" + t.slice(0, 2) + ":00"));

  const min = Math.round(j.daily.temperature_2m_min[0]);
  const max = Math.round(j.daily.temperature_2m_max[0]);
  const { icon, label } = codeInfo(j.daily.weather_code[0]);

  let tempAt: Weather["tempAt"] = null;
  if (keyTime) {
    const i = idx(keyTime);
    if (i >= 0) tempAt = { time: keyTime, temp: Math.round(h.temperature_2m[i]) };
  }

  // Precipitation window during waking hours (06-22): first and last hour with probability >= 40%.
  let first = -1, last = -1, probMax = 0;
  for (let i = 6; i <= 22 && i < h.time.length; i++) {
    const p = h.precipitation_probability[i] ?? 0;
    probMax = Math.max(probMax, p);
    if (p >= 40) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const window = first >= 0 ? `${String(first).padStart(2, "0")}:00–${String(last + 1).padStart(2, "0")}:00` : null;
  const snow = (j.daily.snowfall_sum[0] ?? 0) > 0;

  const warnings = await getWarnings(date).catch(() => []);

  // Practical tips, rule-based so they never invent anything the forecast doesn't say.
  const tips: string[] = [];
  const morningMin = Math.min(...h.temperature_2m.slice(5, 10));
  const wetEarlier = h.precipitation.slice(0, 10).some((x: number) => x > 0);
  if (morningMin <= 1 && (wetEarlier || snow)) tips.push("Icy");
  const snowy = snow || icon === "snow";
  const win = window ? ` ${window.replace(/:00/g, "")}` : "";
  if (snowy) tips.push("Snow" + win);
  else if (probMax >= 50) tips.push("Umbrella" + win);
  if ((j.daily.wind_gusts_10m_max[0] ?? 0) >= 60) tips.push("Gusty");

  const hourly: Weather["hourly"] = [];
  for (let i = 6; i <= 23 && i < h.time.length; i++)
    hourly.push({
      h: i,
      t: Math.round(h.temperature_2m[i] * 10) / 10,
      p: h.precipitation_probability[i] ?? 0,
      mm: h.precipitation[i] ?? 0,
      snow: (h.snowfall[i] ?? 0) > 0 || [71, 73, 75, 77, 85, 86].includes(h.weather_code[i]) || (snowy && h.temperature_2m[i] <= 1.5),
    });

  return {
    hourly,
    icon,
    summary: label,
    tempAt,
    min,
    max,
    precip: { probMax, window, sum: Math.round((j.daily.precipitation_sum[0] ?? 0) * 10) / 10, snow },
    warnings,
    tips,
  };
}

function shortWarning(a: any): string {
  // DWD headlines are shouty ("Official WARNING of FROST"); the event name is enough.
  const ev = String(a.event_en || a.event_de || a.headline_en || "").toLowerCase();
  return ev ? ev[0].toUpperCase() + ev.slice(1) : "Weather warning";
}

async function getWarnings(date: string): Promise<Weather["warnings"]> {
  const r = await fetch(`https://api.brightsky.dev/alerts?lat=${HOME.lat}&lon=${HOME.lon}`);
  if (!r.ok) throw new Error(`Bright Sky ${r.status}`);
  const j = (await r.json()) as any;
  const dayStart = berlinTime(date, "00:00").getTime();
  const dayEnd = berlinTime(addDays(date, 1), "00:00").getTime();
  return (j.alerts ?? [])
    .filter((a: any) => new Date(a.onset).getTime() < dayEnd && (!a.expires || new Date(a.expires).getTime() > dayStart))
    .map((a: any) => ({
      headline: shortWarning(a),
      severity: a.severity,
      from: a.onset,
      to: a.expires,
    }));
}
