// Morning: renders the stored briefing. No framework, no remote content.

const $app = document.getElementById("app");
const TZ = "Europe/Berlin";

// ---------- tiny DOM helper (textContent only, so data can never inject HTML) ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const svgNS = "http://www.w3.org/2000/svg";
function svg(markup, cls) {
  const t = document.createElement("template");
  t.innerHTML = markup.trim(); // static markup authored here, never from data
  const s = t.content.firstChild;
  if (cls) s.setAttribute("class", cls);
  return s;
}

// ---------- weather illustrations ----------
const ILLU = {
  sun: `<circle cx="32" cy="30" r="11" fill="#f5c88a"/><g stroke="#f5c88a" stroke-width="2.5" stroke-linecap="round"><line x1="32" y1="9" x2="32" y2="13"/><line x1="32" y1="47" x2="32" y2="51"/><line x1="11" y1="30" x2="15" y2="30"/><line x1="49" y1="30" x2="53" y2="30"/><line x1="17" y1="15" x2="20" y2="18"/><line x1="44" y1="42" x2="47" y2="45"/><line x1="47" y1="15" x2="44" y2="18"/><line x1="20" y1="42" x2="17" y2="45"/></g>`,
  moon: `<path d="M38 14a16 16 0 1 0 12 26A13 13 0 0 1 38 14z" fill="#d9d4f5"/>`,
  cloud: `<path d="M18 44h28a9 9 0 0 0 0-18 13 13 0 0 0-25-2 10 10 0 0 0-3 20z" fill="#9fb3d1"/>`,
  smallSun: `<circle cx="22" cy="22" r="9" fill="#f5c88a"/>`,
  rain: `<g stroke="#9cc7f2" stroke-width="2.5" stroke-linecap="round"><line x1="24" y1="50" x2="21" y2="56"/><line x1="33" y1="50" x2="30" y2="56"/><line x1="42" y1="50" x2="39" y2="56"/></g>`,
  snow: `<g fill="#eef2f8"><circle cx="23" cy="53" r="2.2"/><circle cx="32" cy="56" r="2.2"/><circle cx="41" cy="53" r="2.2"/></g>`,
  bolt: `<path d="M33 46l-6 10h6l-3 7 9-11h-6l3-6z" fill="#f5c88a"/>`,
  fog: `<g stroke="#8d9bb3" stroke-width="2.5" stroke-linecap="round"><line x1="14" y1="50" x2="50" y2="50"/><line x1="18" y1="56" x2="46" y2="56"/></g>`,
};
function illu(icon, night) {
  const parts = {
    clear: [night ? ILLU.moon : ILLU.sun],
    partly: [ILLU.smallSun, ILLU.cloud],
    cloudy: [ILLU.cloud],
    rain: [ILLU.cloud, ILLU.rain],
    snow: [ILLU.cloud, ILLU.snow],
    storm: [ILLU.cloud, ILLU.bolt],
    fog: [ILLU.cloud, ILLU.fog],
  }[icon] || [ILLU.cloud];
  return svg(`<svg xmlns="${svgNS}" viewBox="0 0 64 64">${parts.join("")}</svg>`, "illu");
}
const REFRESH_ICON = `<svg xmlns="${svgNS}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>`;

// ---------- formatting ----------
const fmtTime = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const fmtDayLong = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const fmtDayShort = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const dateAtNoon = (d) => new Date(d + "T12:00:00Z");
const todayBerlin = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const hourBerlin = () => +new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date());

function greeting(name) {
  const hr = hourBerlin();
  const g = hr < 5 ? "Good night" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
  return `${g}, ${name}.`;
}

function lineClass(l) {
  const v = (l.vehicle || "").toUpperCase();
  const n = (l.line || "").toUpperCase();
  if (v === "SUBWAY" || /^U\d/.test(n)) return "U";
  if (v.includes("RAIL") || /^S\d/.test(n)) return "S";
  if (v === "TRAM" || /^M\d/.test(n)) return "T";
  if (v === "BUS") return "B";
  return "";
}

// ---------- sections ----------
function header(b) {
  const today = todayBerlin();
  const forTomorrow = b.date > today;
  const night = hourBerlin() >= 18 || hourBerlin() < 6;
  const updated = fmtTime.format(new Date(b.generatedAt));
  const btn = h("button", { class: "refresh", onclick: manualRefresh, "aria-label": "Refresh" }, svg(REFRESH_ICON), `Updated ${updated} · Refresh`);
  return h(
    "header",
    {},
    h(
      "div",
      {},
      h("div", { class: "eyebrow" }, `Berlin · ${fmtDayLong.format(dateAtNoon(b.date))}${forTomorrow ? " · tomorrow" : ""}`),
      h("h1", {}, greeting(b.greetingName)),
      h("div", { class: "meta" }, btn),
    ),
    b.weather ? illu(b.weather.icon, night && !forTomorrow) : null,
  );
}

function weatherLine(b) {
  const w = b.weather;
  if (!w) return h("div", { class: "wx muted small" }, "Weather unavailable.");
  const temp = w.tempAt ? `${w.tempAt.temp}°` : `${w.min}° / ${w.max}°`;
  // Warnings already say frost/ice; don't repeat them as tips.
  const warned = w.warnings.map((x) => x.headline.toLowerCase()).join(" ");
  const tips = w.tips.filter((t) => !(t === "Icy" && /ic|glätte|glatteis/.test(warned)));
  const bits = [...tips.filter((t) => t !== "Icy" || !w.warnings.length)];
  if (w.warnings.length) bits.unshift("⚠ " + w.warnings.map((x) => x.headline).join(", "));
  const details = h(
    "details",
    { class: "more" },
    h("summary", {}, "Weather details"),
    h(
      "div",
      { class: "small muted" },
      h("div", {}, `Min ${w.min}° · Max ${w.max}°` + (w.tempAt ? ` · ${w.tempAt.temp}° around ${w.tempAt.time}` : "")),
      h("div", {}, w.precip.window ? `Precipitation likely ${w.precip.window} (up to ${w.precip.probMax}%, ${w.precip.sum} mm)` : `Dry (max ${w.precip.probMax}% chance)`),
      w.warnings.map((x) => h("div", { class: "conflict" }, `⚠ ${x.headline}`)),
      h("div", { class: "faint" }, "Open-Meteo · DWD via Bright Sky"),
    ),
  );
  return h(
    "div",
    {},
    h("div", { class: "wx" }, h("span", { class: "temp" }, temp), h("span", { class: "tips" }, bits.join(" · "))),
    w.hourly?.length ? timeline(w.hourly, b) : null,
    h("div", { class: "wx-more" }, details),
  );
}

// One-line day strip: temperature curve, precipitation bars, key hours labelled.
function timeline(hours, b) {
  const W = 360, H = 66, top = 14, curveH = 20, barBase = 52, barMax = 14;
  const n = hours.length, dx = W / n;
  const ts = hours.map((x) => x.t), tmin = Math.min(...ts), tmax = Math.max(...ts), span = Math.max(1, tmax - tmin);
  const y = (t) => top + curveH - ((t - tmin) / span) * curveH;
  const s = document.createElementNS(svgNS, "svg");
  s.setAttribute("viewBox", `0 0 ${W} ${H}`);
  s.setAttribute("class", "strip");
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    s.append(e);
    return e;
  };
  // precipitation as self-explanatory glyphs: ❄ snow, 💧 rain; fainter = less likely, bigger = heavier
  hours.forEach((x, i) => {
    if (x.p < 20) return;
    const size = x.mm >= 1 ? 13 : x.mm >= 0.3 ? 11 : 9;
    const op = (0.3 + 0.7 * x.p / 100).toFixed(2);
    if (x.snow) el("text", { x: (i + 0.5) * dx, y: barBase - 2, class: "snowg", "font-size": size, "fill-opacity": op }, "❄");
    else {
      const k = size / 11; // droplet path, ~11px tall at k=1
      el("path", { d: "M0,-6 C2.2,-2.5 3.6,-0.5 3.6,1.6 A3.6,3.6 0 0 1 -3.6,1.6 C-3.6,-0.5 -2.2,-2.5 0,-6Z", class: "raing", "fill-opacity": op, transform: `translate(${(i + 0.5) * dx},${barBase - 6}) scale(${k})` });
    }
  });
  // temperature curve
  const pts = hours.map((x, i) => `${(i + 0.5) * dx},${y(x.t)}`).join(" ");
  el("polyline", { points: pts, class: "tline" });
  // labels every 3 hours
  hours.forEach((x, i) => {
    if (x.h % 3) return;
    const cx = (i + 0.5) * dx;
    el("text", { x: cx, y: y(x.t) - 5, class: "tlabel" }, `${Math.round(x.t)}°`);
    el("text", { x: cx, y: H - 2, class: "hlabel" }, `${x.h}h`);
  });
  return s;
}

function routeChips(c) {
  const out = [];
  c.legs.forEach((l) => {
    if (l.mode !== "TRANSIT") return;
    if (out.length) out.push(h("span", { class: "arrow" }, "›"));
    out.push(h("span", { class: `line ${lineClass(l)}` }, l.line || "?"), h("span", { class: "small muted" }, `${l.from} ${l.depart || ""}`));
  });
  return h("div", { class: "route" }, out);
}

function commuteCard(b) {
  const s = b.school;
  if (!s?.teaching) return null;
  const c = b.commute;
  if (!c || !c.best) {
    return h(
      "section",
      { class: "card accent coral" },
      h("div", { class: "head" }, h("span", { class: "eyebrow" }, "Graues Kloster")),
      h("div", {}, `Arrive by ${s.arrival}. `, b.sources.commute?.ok === false ? "Routing unavailable right now." : "No connection found."),
    );
  }
  const best = c.best;
  const sev = c.live?.severity;
  const tone = sev === "major" || best.marginMin < 3 ? "coral" : sev === "minor" || best.marginMin < 6 ? "amber" : "mint";
  const earlier = c.alternatives.find((a) => a.leave < best.leave);
  return h(
    "section",
    { class: `card accent ${tone}` },
    h("div", { class: "head" }, h("span", { class: "eyebrow" }, "Graues Kloster"), h("a", { class: "pill", href: c.mapsUrl, target: "_blank", rel: "noopener" }, "Maps")),
    h("div", { class: "leave" }, "Leave by ", h("b", {}, best.leave)),
    routeChips(best),
    h(
      "div",
      { class: "small muted" },
      `Arrive ${best.arrive} · ${best.marginMin} min buffer · ${best.transfers === 0 ? "direct" : best.transfers + " transfer" + (best.transfers > 1 ? "s" : "")}`,
      earlier ? ` · Earlier: ${earlier.leave}` : "",
    ),
    c.early ? h("div", { class: "early" }, `${c.early.title} at ${c.early.time}: `, c.early.leave ? h("b", {}, `leave by ${c.early.leave}`) : "no connection found") : null,
    liveLines(c),
    h(
      "details",
      { class: "more" },
      h("summary", {}, "Route & alternatives"),
      h(
        "ul",
        { class: "legs" },
        best.legs.map((l) =>
          l.mode === "WALK"
            ? h("li", {}, h("span", { class: "muted" }, `${l.minutes} min`), h("span", { class: "muted" }, "Walk"))
            : h(
                "li",
                {},
                h("span", {}, l.depart || ""),
                h("span", {}, h("span", { class: `line ${lineClass(l)}` }, l.line), ` ${l.from} → ${l.to}`, h("span", { class: "faint" }, ` · ${l.stops ?? "?"} stops, arr. ${l.arrive || ""}`)),
              ),
        ),
      ),
      c.alternatives.map((a) =>
        h("div", { class: "alt" }, h("b", {}, a.leave), ` → ${a.arrive} `, h("span", { class: "muted" }, a.legs.filter((l) => l.mode === "TRANSIT").map((l) => l.line).join(" › ")), a.marginMin < 3 ? h("span", { class: "note" }, " tight") : null),
      ),
      h("div", { class: "faint small" }, c.live ? `Live check (VBB) at ${fmtTime.format(new Date(c.live.checkedAt))}.` : "Based on the published timetable."),
    ),
  );
}

function liveLines(c) {
  if (!c.live) return null;
  const out = [];
  for (const l of c.live.legs) {
    if (l.cancelled) out.push(h("div", { class: "conflict small" }, `${l.line} ${l.planned} from ${l.stop} is cancelled`));
    else if (l.delayMin != null && l.delayMin >= 2) out.push(h("div", { class: "note" }, `${l.line} +${l.delayMin} min`));
    for (const r of l.remarks) out.push(h("div", { class: "note" }, `${l.line}: ${r}`));
  }
  if (c.liveAlternative) {
    const a = c.liveAlternative.connection;
    out.push(h("div", { class: "small" }, "Safer: leave ", h("b", {}, a.leave), ` → ${a.arrive} via ${a.legs.filter((l) => l.mode === "TRANSIT").map((l) => l.line).join(" › ")}`));
  }
  return out.length ? h("div", { class: "live" }, out) : null;
}

function freeDayCard(b) {
  const f = b.freeDay;
  if (!f) return null;
  const rows = [];
  const label = f.holiday ? f.holiday : f.weekend ? "Weekend" : b.school?.reason || "No teaching today";
  if (f.firstEvent) rows.push(h("div", {}, `First up: ${f.firstEvent.title} at ${fmtTime.format(new Date(f.firstEvent.start))}`));
  else rows.push(h("div", {}, "No appointments in your calendars."));
  if (f.longestFree && f.longestFree.minutes >= 90) {
    const hrs = Math.floor(f.longestFree.minutes / 60), m = f.longestFree.minutes % 60;
    rows.push(h("div", { class: "muted small" }, `Longest free stretch: ${fmtTime.format(new Date(f.longestFree.from))}–${fmtTime.format(new Date(f.longestFree.to))} (${hrs} h${m ? " " + m + " min" : ""})`));
  }
  const w = b.weather;
  if (w && w.precip.probMax < 30 && w.max >= 5 && f.longestFree?.minutes >= 120) rows.push(h("div", { class: "small" }, "Dry enough for something outdoors."));
  return h("section", { class: "card accent lavender" }, h("div", { class: "head" }, h("span", { class: "eyebrow" }, label)), rows);
}

function agendaItems(b) {
  const items = [];
  for (const l of b.school?.teaching ? b.school.lessons : [])
    items.push({ sort: l.start, time: l.start, title: l.kind === "class" ? `${l.label} · ${l.periods}` : l.label, sub: `${l.start}–${l.end}`, note: l.note, lesson: true });
  for (const e of b.agenda)
    items.push({
      sort: e.allDay ? "00:00" : e.startLocal,
      time: e.allDay ? "all day" : e.startLocal,
      title: e.title,
      tag: e.role === "school" ? "Schule" : e.role === "holiday" ? "Feiertag" : e.calendar !== "Primary" ? e.calendar : null,
      sub: [e.allDay ? null : `${e.startLocal}–${e.endLocal}`, e.location].filter(Boolean).join(" · "),
      desc: e.description,
      link: e.link,
      conflict: b.conflicts.some(([x, y]) => x === e.title || y === e.title),
    });
  return items.sort((x, y) => x.sort.localeCompare(y.sort));
}

function agendaCard(b) {
  const title = b.date > todayBerlin() ? "Tomorrow" : "Today";
  const items = agendaItems(b);
  if (b.sources.calendar?.ok === false && !items.length) return h("section", { class: "card" }, h("div", { class: "eyebrow" }, title), h("p", { class: "empty" }, "Calendar unavailable."));
  return h(
    "section",
    { class: "card" },
    h("div", { class: "head" }, h("span", { class: "eyebrow" }, title), b.school?.short ? h("span", { class: "pill" }, "Kurzstunden") : null),
    items.length
      ? h(
          "ul",
          { class: "tl" },
          items.map((it) =>
            h(
              "li",
              { class: it.lesson ? "lesson" : "" },
              h(
                "details",
                {},
                h("summary", {}, h("span", { class: "t" }, it.time), h("span", { class: it.conflict ? "conflict" : "" }, it.title, it.note ? h("div", { class: "note" }, it.note) : null), h("span", { class: "tag" }, it.tag || "")),
                h("div", { class: "detail" }, it.sub || "", it.desc ? "\n" + it.desc : "", it.link ? h("div", {}, h("a", { href: it.link, target: "_blank", rel: "noopener" }, "Open in Calendar")) : null),
              ),
            ),
          ),
        )
      : h("p", { class: "empty" }, "Nothing scheduled."),
    b.conflicts.length ? h("div", { class: "conflict small" }, `Overlap: ${b.conflicts.map((c) => c.join(" ↔ ")).join(", ")}`) : null,
  );
}

function herCard(b) {
  const her = b.her;
  if (!her) return null;
  const rows = [];
  if (her.empty) rows.push(h("p", { class: "empty" }, "No entries in her calendar (that doesn't mean she's free)."));
  for (const a of her.away) rows.push(h("div", { class: "note" }, `Away: ${a.title}`));
  for (const e of her.events.filter((e) => !(e.allDay && e.multiDay)))
    rows.push(h("div", { class: "tl-row" }, h("span", { class: "t muted" }, e.allDay ? "all day  " : `${e.startLocal}–${e.endLocal}  `), e.title));
  if (her.sharedEvening) rows.push(h("div", { class: "small muted" }, `♡ ${her.sharedEvening}`));
  return h("section", { class: "card accent pink" }, h("div", { class: "head" }, h("span", { class: "eyebrow" }, "Her day")), rows);
}

function comingUpCard(b) {
  if (!b.comingUp?.length) return null;
  return h(
    "section",
    { class: "card accent amber" },
    h("div", { class: "head" }, h("span", { class: "eyebrow" }, "Coming up at school")),
    b.comingUp.slice(0, 6).map((u) => h("div", { class: "small" }, h("b", {}, fmtDayShort.format(dateAtNoon(u.date))), ` · ${u.title} `, h("span", { class: "faint" }, u.tag))),
  );
}

function flags(b) {
  const out = [];
  if (b.needsReconnect)
    out.push(h("div", { class: "banner coral" }, "Google access expired. ", h("a", { href: "/auth/login" }, "Reconnect")));
  if (b.school?.teaching && b.school.short) out.push(h("div", { class: "banner amber" }, "Shortened school day: Kurzstundenplan."));
  for (const f of b.school?.flags ?? []) out.push(h("div", { class: "banner amber" }, `Check: ${f}`));
  return out;
}

function footer(b, lastError) {
  const bad = Object.entries(b.sources).filter(([, s]) => !s.ok);
  return h(
    "div",
    {},
    h("div", { class: "foot" }, h("a", { class: "btn", href: "intent://#Intent;package=com.google.android.gm;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end" }, "Open Gmail"), pushButton(), h("a", { class: "faint", href: "/auth/logout" }, "Sign out")),
    h(
      "div",
      { class: "status" },
      `Briefing for ${fmtDayShort.format(dateAtNoon(b.date))} · generated ${new Date(b.generatedAt).toLocaleString("de-DE", { timeZone: TZ })}`,
      bad.length ? h("div", { class: "conflict" }, `Unavailable: ${bad.map(([k, s]) => `${k} (${s.error})`).join("; ")}`) : null,
      b.missingCalendars?.length ? h("div", {}, `Not found in your calendar list: ${b.missingCalendars.join(", ")}`) : null,
      lastError ? h("div", { class: "note" }, `Last refresh failed at ${new Date(lastError.at).toLocaleString("de-DE", { timeZone: TZ })}; showing the last good briefing.`) : null,
    ),
  );
}

function pushButton() {
  if (!("PushManager" in window) || Notification.permission === "granted" && localStorage.pushOk) return null;
  return h("button", { class: "btn", onclick: enablePush }, "🔔 06:30");
}

async function enablePush(ev) {
  try {
    if ((await Notification.requestPermission()) !== "granted") return alertInline("Notifications are blocked in Chrome settings.");
    const { key } = await (await fetch("/api/push/key")).json();
    const reg = await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
    const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub) });
    if (!r.ok) throw new Error("subscribe failed");
    localStorage.pushOk = "1";
    await fetch("/api/push/test", { method: "POST" });
    ev.currentTarget?.remove?.();
  } catch (e) {
    alertInline("Could not enable notifications: " + e.message);
  }
}

// ---------- mail ----------
const fmtMailDate = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function mailRow(m, compact) {
  const body = h("div", { class: "mail-body" });
  const det = h(
    "details",
    { class: "mail" + (compact ? " compact" : "") },
    h(
      "summary",
      {},
      h("span", { class: "who" }, m.group && compact ? m.group : m.from),
      h("span", { class: "what" }, m.summary || m.subject, m.amount ? ` · ${m.amount}` : ""),
      m.action && !compact ? h("div", { class: "note" }, `→ ${m.action}`) : null,
      m.carried ? h("span", { class: "faint small" }, " (earlier)") : null,
    ),
    body,
  );
  det.addEventListener("toggle", async () => {
    if (!det.open || body.dataset.loaded) return;
    body.dataset.loaded = "1";
    body.append(h("div", { class: "faint small" }, "Loading…"));
    try {
      const r = await fetch(`/api/mail/${m.id}`);
      const j = r.ok ? await r.json() : null;
      body.replaceChildren(...[
        h("div", { class: "small muted" }, `${m.from} <${m.fromAddr}>`),
        h("div", { class: "small muted" }, `${m.subject} · ${fmtMailDate.format(new Date(m.date))}`),
        m.attachments?.length ? h("div", { class: "small faint" }, "📎 " + m.attachments.map((a) => `${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB)`).join(", ")) : null,
        gmailButton(m),
        mailText(j?.body || "(Body no longer stored.)"),
      ].filter(Boolean));
    } catch {
      body.replaceChildren(h("div", { class: "faint small" }, "Couldn't load this email."));
    }
  });
  return det;
}

// Gmail's Android app has no deep link to a single message. On Android: copy the subject, open the app.
const GMAIL_APP = "intent://#Intent;package=com.google.android.gm;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end";
function gmailButton(m) {
  if (!/Android/i.test(navigator.userAgent))
    return h("a", { class: "pill gm", href: `https://mail.google.com/mail/u/0/#all/${m.threadId || m.id}`, target: "_blank", rel: "noopener" }, "Open in Gmail");
  const a = h("a", { class: "pill gm", href: GMAIL_APP }, "Open in Gmail (subject copied)");
  a.addEventListener("click", () => { navigator.clipboard?.writeText(m.subject).catch(() => {}); });
  return a;
}

// Render plain-text mail: paragraphs, [text](url) and bare URLs as tappable links (never auto-loaded).
function mailText(body) {
  const box = h("div", { class: "mail-text" });
  const LINK = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|\(?(https?:\/\/[^\s<>()\]]+)\)?/g;
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "link"; } };
  for (const para of body.split(/\n{2,}/)) {
    const p = h("p");
    let last = 0, m;
    while ((m = LINK.exec(para))) {
      p.append(para.slice(last, m.index));
      let url = m[2] || m[3], end = m.index + m[0].length;
      if (!m[2]) { const t = url.match(/[.,;:!?]+$/); if (t) { url = url.slice(0, -t[0].length); end -= t[0].length + (m[0].endsWith(")") ? 1 : 0); } }
      p.append(h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, m[1] || host(url)));
      last = end;
    }
    p.append(para.slice(last));
    if (p.textContent.trim()) box.append(p);
  }
  return box;
}

function insightsBanners(b) {
  return (b.mail?.insights ?? []).map((t) => h("div", { class: "banner blue" }, t));
}

function mailCard(b) {
  const m = b.mail;
  if (!m) return b.sources.mail?.ok === false ? h("section", { class: "card" }, h("div", { class: "eyebrow" }, "Needs attention"), h("p", { class: "empty" }, "Mail unavailable.")) : null;
  if (!m.important.length) return null;
  const urgent = m.important.some((x) => x.urgency === "high");
  return h(
    "section",
    { class: `card accent ${urgent ? "coral" : "amber"}` },
    h("div", { class: "head" }, h("span", { class: "eyebrow" }, m.triaged ? "Needs attention" : "Primary inbox")),
    m.important.slice(0, 8).map((x) => mailRow(x, false)),
    m.important.length > 8 ? h("details", { class: "more" }, h("summary", {}, `${m.important.length - 8} more`), m.important.slice(8).map((x) => mailRow(x, false))) : null,
  );
}

function schoolMailCard(b) {
  const s = b.mail?.school ?? [];
  if (!s.length) return null;
  return h(
    "section",
    { class: "card accent blue" },
    h("div", { class: "head" }, h("span", { class: "eyebrow" }, `School mail · ${s.length}`)),
    s.slice(0, 6).map((x) => mailRow(x, false)),
    s.length > 6 ? h("details", { class: "more" }, h("summary", {}, `${s.length - 6} more`), s.slice(6).map((x) => mailRow(x, false))) : null,
  );
}

function routineMail(b) {
  const r = b.mail?.routine ?? [];
  if (!r.length) return null;
  const groups = new Map();
  for (const m of r) {
    const k = m.group || m.from;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(m);
  }
  return h(
    "details",
    { class: "routine" },
    h("summary", {}, `Routine mail / ${String(r.length).padStart(2, "0")}`),
    [...groups.entries()].map(([k, ms]) =>
      ms.length === 1
        ? mailRow(ms[0], true)
        : h("details", { class: "mail compact" }, h("summary", {}, h("span", { class: "who" }, k), h("span", { class: "what" }, `${ms.length} emails`)), h("div", { class: "nested" }, ms.map((x) => mailRow({ ...x, group: null }, true)))),
    ),
  );
}

// ---------- tasks (fetched live, separate from the briefing) ----------
const $tasks = h("section", { class: "card accent lavender", id: "tasks" });
const todayStr = () => todayBerlin();
const tomorrowStr = () => { const d = new Date(todayBerlin() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

function taskRow(t) {
  const btn = h("button", { class: "check", "aria-label": "Done" });
  const extra = [
    t.notes ? h("div", { class: "tnotes" }, t.notes) : null,
    ...t.links.map((l) => h("a", { href: l.link, target: "_blank", rel: "noopener" }, /mail\.google/.test(l.link) ? `✉ ${l.description}` : l.description)),
    t.webViewLink ? h("a", { href: t.webViewLink, target: "_blank", rel: "noopener" }, "Open in Google Tasks") : null,
    h("span", { class: "faint" }, t.listTitle),
  ];
  const row = h(
    "details",
    { class: "task" },
    h("summary", {}, btn, h("span", { class: "ttl" }, t.title, t.links.length ? h("span", { class: "faint" }, " ✉") : null), t.due ? h("span", { class: "due" + (t.due < todayStr() ? " over" : "") }, dueLabel(t.due)) : h("span")),
    h("div", { class: "tdetail" }, extra),
  );
  btn.addEventListener("click", async (ev) => {
    ev.preventDefault(); // don't toggle the details
    row.classList.add("done");
    const r = await fetch("/api/tasks/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ list: t.list, id: t.id }) });
    if (!r.ok) { row.classList.remove("done"); alertInline("Couldn't complete that task."); }
    else setTimeout(() => row.remove(), 600);
  });
  return row;
}

function dueLabel(d) {
  if (d < todayStr()) return "overdue";
  if (d === todayStr()) return "today";
  if (d === tomorrowStr()) return "tomorrow";
  return fmtDayShort.format(dateAtNoon(d));
}

async function loadTasks() {
  try {
    const r = await fetch("/api/tasks", { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) {
      $tasks.replaceChildren(h("div", { class: "head" }, h("span", { class: "eyebrow" }, "Tasks")), j.reconnect ? h("p", { class: "empty" }, "Tasks need permission. ", h("a", { href: "/auth/login" }, "Reconnect Google")) : h("p", { class: "empty" }, "Tasks unavailable."));
      return;
    }
    const soon = j.tasks.filter((t) => t.due && t.due <= tomorrowStr());
    const rest = j.tasks.filter((t) => !(t.due && t.due <= tomorrowStr()));
    $tasks.replaceChildren(
      h("div", { class: "head" }, h("span", { class: "eyebrow" }, `Tasks · ${j.tasks.length}`)),
      ...(soon.length ? soon.map((t) => taskRow(t)) : [h("p", { class: "empty small" }, "Nothing due today or tomorrow.")]),
      rest.length ? h("details", { class: "more" }, h("summary", {}, `${rest.length} more`), rest.map((t) => taskRow(t))) : "",
    );
  } catch {
    /* offline: keep whatever is shown */
  }
}

function render(data) {
  const b = data.briefing;
  $app.replaceChildren();
  if (!b) {
    $app.append(h("p", { class: "empty" }, "No briefing yet."), h("button", { class: "btn", onclick: manualRefresh }, "Generate now"));
    return;
  }
  $app.append(header(b), weatherLine(b), ...flags(b), ...insightsBanners(b), commuteCard(b) || freeDayCard(b) || "", $tasks, agendaCard(b), herCard(b) || "", mailCard(b) || "", schoolMailCard(b) || "", comingUpCard(b) || "", routineMail(b) || "", footer(b, data.lastError));
}

// ---------- data ----------
async function load() {
  try {
    const r = await fetch("/api/briefing", { cache: "no-store" });
    if (r.status === 401) return (location.href = "/login");
    render(await r.json());
    loadTasks();
  } catch {
    if (!$app.querySelector("header")) $app.replaceChildren(h("p", { class: "empty" }, "Offline and nothing cached yet."));
  }
}

async function manualRefresh(ev) {
  const btn = ev?.currentTarget;
  if (btn) { btn.disabled = true; btn.classList.add("spin"); }
  try {
    const r = await fetch("/api/refresh", { method: "POST" });
    const j = await r.json();
    if (!r.ok) alertInline(j.error || "Refresh failed");
    else await load();
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove("spin"); }
  }
}

function alertInline(msg) {
  $app.prepend(h("div", { class: "banner amber" }, msg));
}

document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && load());
window.addEventListener("focus", load);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
load();
