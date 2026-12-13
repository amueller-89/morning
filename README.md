# Morning

Private daily briefing PWA. Cloudflare Worker + Cron + KV. See the plan doc for architecture.

## One-time setup

1. `npm install`
2. `npx wrangler login`
3. `npx wrangler kv namespace create morning` and paste the id into `wrangler.toml`.
4. Set `OWNER_EMAIL` in `wrangler.toml` to your Gmail address.
5. `npx wrangler deploy` once to get your URL (`https://morning.<you>.workers.dev`).
6. Google Cloud console:
   - New project, enable **Google Calendar API**, **Gmail API**, **Routes API**.
   - Google Auth Platform: audience **External**, add yourself as test user, scopes
     `openid`, `email`, `calendar.readonly`, `gmail.readonly`. Try **Publish app** to avoid 7-day token expiry.
   - Clients: create **Web application**, redirect URI `https://morning.<you>.workers.dev/auth/callback`.
   - Billing: attach a billing account. Credentials: API key restricted to **Routes API**.
     Quotas: cap Routes API at ~50 requests/day. Budgets: alert at 5 EUR.
7. Secrets:
   ```sh
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put MAPS_API_KEY
   openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
   openssl rand 32 | base64 | tr '+/' '-_' | tr -d '=' | npx wrangler secret put TOKEN_KEY
   ```
8. Open the URL, sign in with Google, tap **Generate now**. In Chrome on Android: menu > Add to Home screen.

## Schedule

Crons run at 21:30/22:30 and 04:28/05:28 UTC; the Worker only acts at 23:30 and 06:28 Berlin time,
so DST needs no maintenance. The evening run briefs the next day; the morning run refreshes today.

## Status

- Done: auth, layout, calendar (incl. hidden calendars), school timetable + Kurzstunden, weather + DWD warnings, commute.
- Next: web push at 06:30, VBB live delays/disruptions, email intelligence.
