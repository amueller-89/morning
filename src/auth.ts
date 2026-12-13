// Owner-only auth: Google sign-in, one allowed email, HMAC-signed session cookie.
// The same OAuth grant gives us the offline refresh token for Calendar + Gmail (read-only).

import type { Env } from "./env";

const SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/tasks", // read + tick off; the only write scope
].join(" ");

const SESSION_DAYS = 90;

/** gmail.com and googlemail.com are the same mailbox; Google may report either. */
export function normEmail(e: string): string {
  return e.trim().toLowerCase().replace(/@googlemail\.com$/, "@gmail.com");
}
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function sign(secret: string, data: string): Promise<string> {
  return b64url(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(data)));
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function getCookie(req: Request, name: string): string | null {
  const h = req.headers.get("Cookie") ?? "";
  for (const part of h.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

export async function isAuthed(req: Request, env: Env): Promise<boolean> {
  const c = getCookie(req, "session");
  if (!c) return false;
  const [payload, sig] = c.split(".");
  if (!payload || !sig) return false;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), unb64url(sig), enc.encode(payload));
  if (!ok) return false;
  const data = JSON.parse(dec.decode(unb64url(payload))) as { email: string; exp: number };
  return normEmail(data.email) === normEmail(env.OWNER_EMAIL) && data.exp > Date.now();
}

function redirectUri(req: Request): string {
  return new URL("/auth/callback", req.url).toString();
}

export async function login(req: Request, env: Env): Promise<Response> {
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  u.searchParams.set("redirect_uri", redirectUri(req));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPES);
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("login_hint", env.OWNER_EMAIL);
  u.searchParams.set("state", state);
  return new Response(null, {
    status: 302,
    headers: { Location: u.toString(), "Set-Cookie": cookie("oauth_state", state, 600) },
  });
}

export async function callback(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state !== getCookie(req, "oauth_state")) {
    return new Response("Sign-in failed (state mismatch). Try again.", { status: 400 });
  }
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(req),
      grant_type: "authorization_code",
    }),
  });
  if (!r.ok) return new Response("Token exchange failed: " + (await r.text()), { status: 502 });
  const tok = (await r.json()) as { id_token: string; refresh_token?: string; access_token: string; expires_in: number };
  // id_token comes straight from Google's token endpoint over TLS, so decoding without verifying the signature is fine here.
  const claims = JSON.parse(dec.decode(unb64url(tok.id_token.split(".")[1]))) as { email: string; email_verified: boolean };
  if (!claims.email_verified || normEmail(claims.email) !== normEmail(env.OWNER_EMAIL)) {
    return new Response("This dashboard is private.", { status: 403 });
  }
  if (tok.refresh_token) await storeRefreshToken(env, tok.refresh_token);
  await env.KV.put("google:access", JSON.stringify({ token: tok.access_token, exp: Date.now() + (tok.expires_in - 60) * 1000 }));
  await env.KV.delete("google:needsReconnect");

  const payload = b64url(enc.encode(JSON.stringify({ email: normEmail(claims.email), exp: Date.now() + SESSION_DAYS * 864e5 })));
  const session = `${payload}.${await sign(env.SESSION_SECRET, payload)}`;
  const h = new Headers({ Location: "/" });
  h.append("Set-Cookie", cookie("session", session, SESSION_DAYS * 86400));
  h.append("Set-Cookie", cookie("oauth_state", "", 0));
  return new Response(null, { status: 302, headers: h });
}

export function logout(): Response {
  return new Response(null, { status: 302, headers: { Location: "/login", "Set-Cookie": cookie("session", "", 0) } });
}

// ---- Refresh token storage, AES-GCM encrypted at rest in KV ----

async function aesKey(env: Env) {
  return crypto.subtle.importKey("raw", unb64url(env.TOKEN_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function storeRefreshToken(env: Env, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), enc.encode(token));
  await env.KV.put("google:refresh", `${b64url(iv)}.${b64url(ct)}`);
}

async function loadRefreshToken(env: Env): Promise<string | null> {
  const v = await env.KV.get("google:refresh");
  if (!v) return null;
  const [iv, ct] = v.split(".");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(iv) }, await aesKey(env), unb64url(ct));
  return dec.decode(pt);
}

export class ReconnectNeeded extends Error {}

/** A valid Google access token, refreshing if needed. Throws ReconnectNeeded if the grant died. */
export async function googleAccessToken(env: Env): Promise<string> {
  const cached = await env.KV.get<{ token: string; exp: number }>("google:access", "json");
  if (cached && cached.exp > Date.now()) return cached.token;
  const refresh = await loadRefreshToken(env);
  if (!refresh) throw new ReconnectNeeded("No Google grant stored yet");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });
  if (!r.ok) {
    const body = await r.text();
    if (body.includes("invalid_grant")) {
      await env.KV.put("google:needsReconnect", "1");
      throw new ReconnectNeeded("Google sign-in expired");
    }
    throw new Error(`Token refresh failed: ${r.status}`);
  }
  const tok = (await r.json()) as { access_token: string; expires_in: number };
  await env.KV.put("google:access", JSON.stringify({ token: tok.access_token, exp: Date.now() + (tok.expires_in - 60) * 1000 }));
  return tok.access_token;
}
