// Web Push without payload: the service worker shows a fixed, non-personal text.
// No payload means no RFC 8291 encryption is needed, only VAPID (RFC 8292) auth.

import type { Env } from "./env";

interface Sub {
  endpoint: string;
  keys?: { p256dh: string; auth: string };
}

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function vapidJwt(env: Env, audience: string): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE_JWK), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: `mailto:${env.OWNER_EMAIL}` })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `${header}.${claims}.${b64url(sig)}`;
}

export async function saveSubscription(env: Env, sub: Sub) {
  const all = (await env.KV.get<Sub[]>("push:subs", "json")) ?? [];
  if (!all.some((s) => s.endpoint === sub.endpoint)) all.push({ endpoint: sub.endpoint });
  await env.KV.put("push:subs", JSON.stringify(all));
}

export async function sendPushAll(env: Env): Promise<{ sent: number; failed: number }> {
  const all = (await env.KV.get<Sub[]>("push:subs", "json")) ?? [];
  const keep: Sub[] = [];
  let sent = 0, failed = 0;
  for (const s of all) {
    const aud = new URL(s.endpoint).origin;
    const r = await fetch(s.endpoint, {
      method: "POST",
      headers: {
        TTL: "3600",
        Urgency: "high",
        Topic: "briefing",
        Authorization: `vapid t=${await vapidJwt(env, aud)}, k=${env.VAPID_PUBLIC}`,
        "Content-Length": "0",
      },
    });
    if (r.status === 404 || r.status === 410) { failed++; continue; } // subscription gone
    keep.push(s);
    r.ok ? sent++ : failed++;
  }
  await env.KV.put("push:subs", JSON.stringify(keep));
  return { sent, failed };
}
