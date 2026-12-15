# Mawalking Radio

The Mawalking Radio app: live African Rhumba 24/7, the station schedule, a directory of Rhumba venues, song requests, and a notification when each new song starts. It installs on phones as an app (a PWA) and runs on Cloudflare's free plan.

**To put it online, follow [DEPLOY.md](DEPLOY.md).**

## What's inside

| Folder | What it is |
|---|---|
| `web/` | The app people use: React, built into `dist/` by `npm run build` |
| `web/public/` | Icons, manifest, service worker (`sw.js`, offline support and alerts), security headers |
| `worker/` | The backend: a Cloudflare Worker that serves the app and the `/api/*` endpoints, and runs the once-a-minute track check |
| `migrations/` | Database tables (Cloudflare D1, which is SQLite) |
| `scripts/` | Build, push-key generator, and the venue import from the old Caffeine app |
| `test/` | Automated tests, plus a local preview server used for browser testing |

## How the main pieces work

- **Sign-in:** Google sign-in or a 6-digit code sent by email. Both are tied to the email address, so one person has one account either way. Sessions are stored as a secure cookie for 30 days; the database only holds a hash of the session token.
- **Admins** are whoever signs in with an address listed in `ADMIN_EMAILS` in wrangler.jsonc. There is no admin ID to lose.
- **Venues:** signed-in users can suggest up to 5 venues every 30 days. The server creates each venue's ID and finds its map location from the address (via OpenStreetMap). Venues stay hidden until an admin approves them. Every admin action is logged under Admin → Activity.
- **Track alerts:** a scheduled job checks AzuraCast's now-playing every minute. When the song changes, it sends a small "wake up" push to subscribed devices, which then fetch the current song and show it. The push carries no song data and no encryption work is needed, which keeps the work tiny enough for the free plan. Alerts go out in batches that rotate fairly through subscribers (`PUSH_BATCH_SIZE`).
- **Station data:** now-playing and the schedule come from your AzuraCast server (`STATION_BASE`), cached briefly so your station isn't hit by every listener.

## Commands

```bash
npm install          # once
npm test             # backend and import tests (Node 22.5+)
npm run build        # build the app into dist/
npm run dev          # run locally with Cloudflare's dev server (http://localhost:8787)
npm run deploy       # build and publish
```

For local development, run `npm run db:migrate:local` once. Create a file named `.dev.vars` containing your local secrets, for example:

```
VAPID_PRIVATE_JWK={"kty":"EC",...}
RESEND_API_KEY=re_...
```

## Not carried over from the Caffeine app

- **Chromecast button:** not included yet.
- **Internet Identity sign-in:** replaced by Google and email sign-in.
- **Pending venues:** the export only reads approved venues (see DEPLOY.md, step 8).
