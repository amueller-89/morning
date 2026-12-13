import type { Env } from "./env";
import { callback, isAuthed, login, logout } from "./auth";
import { buildBriefing, type Briefing } from "./briefing";
import { berlinDate, berlinParts, berlinTime } from "./time";
import { saveSubscription, sendPushAll } from "./push";
import { mailBody } from "./mail";
import { completeTask, listTasks, ScopeMissing } from "./tasks";
import { ReconnectNeeded } from "./auth";

const PUBLIC_PATHS = new Set(["/login", "/login.html", "/privacy", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png", "/style.css", "/robots.txt", "/privacy.html"]);

const SECURITY_HEADERS: Record<string, string> = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // No remote content of any kind: email bodies can never load trackers.
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
};

function withHeaders(r: Response, extra: Record<string, string> = {}): Response {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) h.set(k, v);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function refresh(env: Env, kind: Briefing["kind"]): Promise<Briefing> {
  const prev = await env.KV.get<Briefing>("briefing:latest", "json");
  try {
    const b = await buildBriefing(env, kind);
    const allFailed = Object.values(b.sources).every((s) => !s.ok);
    // Keep the last good briefing if nothing at all worked; record the failure separately.
    if (allFailed && prev) {
      await env.KV.put("briefing:lastError", JSON.stringify({ at: new Date().toISOString(), sources: b.sources }));
      return { ...prev, needsReconnect: b.needsReconnect };
    }
    await env.KV.put("briefing:latest", JSON.stringify(b));
    await env.KV.delete("briefing:lastError");
    return b;
  } catch (e) {
    await env.KV.put("briefing:lastError", JSON.stringify({ at: new Date().toISOString(), error: String(e) }));
    if (prev) return prev;
    throw e;
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/auth/login") return login(req, env);
    if (path === "/auth/callback") return callback(req, env);
    if (path === "/auth/logout") return logout();
    if (PUBLIC_PATHS.has(path)) return withHeaders(await env.ASSETS.fetch(req));

    const authed = await isAuthed(req, env);
    if (!authed) {
      if (path.startsWith("/api/")) return withHeaders(json({ error: "unauthenticated" }, 401));
      return withHeaders(Response.redirect(new URL("/login", req.url).toString(), 302));
    }

    if (path === "/api/briefing" && req.method === "GET") {
      const [b, lastError] = await Promise.all([
        env.KV.get("briefing:latest", "json"),
        env.KV.get("briefing:lastError", "json"),
      ]);
      return withHeaders(json({ briefing: b, lastError }));
    }

    if (path === "/api/refresh" && req.method === "POST") {
      // Cheap rate limit: one manual refresh per 2 minutes (each one costs Routes API calls).
      const last = Number((await env.KV.get("refresh:last")) ?? 0);
      if (Date.now() - last < 120_000) return withHeaders(json({ error: "Please wait a moment before refreshing again." }, 429));
      await env.KV.put("refresh:last", String(Date.now()));
      const b = await refresh(env, "manual");
      return withHeaders(json({ briefing: b }));
    }

    if (path.startsWith("/api/mail/") && req.method === "GET") {
      const m = await mailBody(env, path.slice("/api/mail/".length));
      return withHeaders(m ? json(m) : json({ error: "not found" }, 404));
    }
    if (path === "/api/tasks" && req.method === "GET") {
      try {
        return withHeaders(json({ tasks: await listTasks(env) }));
      } catch (e) {
        const reconnect = e instanceof ScopeMissing || e instanceof ReconnectNeeded;
        return withHeaders(json({ error: String(e instanceof Error ? e.message : e), reconnect }, reconnect ? 403 : 502));
      }
    }
    if (path === "/api/tasks/complete" && req.method === "POST") {
      const { list, id } = (await req.json()) as { list: string; id: string };
      if (!list || !id) return withHeaders(json({ error: "bad request" }, 400));
      try {
        await completeTask(env, list, id);
        return withHeaders(json({ ok: true }));
      } catch (e) {
        return withHeaders(json({ error: String(e instanceof Error ? e.message : e) }, 502));
      }
    }
    if (path === "/api/push/key") return withHeaders(json({ key: env.VAPID_PUBLIC }));
    if (path === "/api/push/subscribe" && req.method === "POST") {
      const sub = (await req.json()) as { endpoint: string };
      if (!sub?.endpoint?.startsWith("https://")) return withHeaders(json({ error: "bad subscription" }, 400));
      await saveSubscription(env, sub);
      return withHeaders(json({ ok: true }));
    }
    if (path === "/api/push/test" && req.method === "POST") return withHeaders(json(await sendPushAll(env)));

    if (path.startsWith("/api/")) return withHeaders(json({ error: "not found" }, 404));
    // App shell and service worker; never cache HTML at the edge.
    return withHeaders(await env.ASSETS.fetch(req), path === "/" || path.endsWith(".html") ? { "Cache-Control": "no-store" } : {});
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Crons fire for both CET and CEST; act only when Berlin wall clock says it's time.
    const p = berlinParts(new Date(event.scheduledTime));
    const mins = p.hour * 60 + p.minute;
    if (Math.abs(mins - (23 * 60 + 30)) <= 10) ctx.waitUntil(refresh(env, "evening"));
    else if (Math.abs(mins - (6 * 60 + 28)) <= 10)
      ctx.waitUntil(
        refresh(env, "morning").finally(async () => {
          // Notify at 06:30 sharp-ish: wait out the remainder if the refresh was quick.
          const wait = berlinTime(berlinDate(new Date()), "06:30").getTime() - Date.now();
          if (wait > 0 && wait < 5 * 60000) await new Promise((r) => setTimeout(r, wait));
          await sendPushAll(env);
        }),
      );
  },
} satisfies ExportedHandler<Env>;
