# Deploying Mawalking Radio on Cloudflare

This takes about an hour the first time. Everything here runs on free plans.

You'll set up four accounts or services, all free:

| What | Why |
|---|---|
| **Cloudflare** | Hosts the app, its backend, the database and the once-a-minute track check |
| **Resend** (resend.com) | Sends sign-in codes and "new venue" alerts by email |
| **Google Cloud** (console.cloud.google.com) | Lets people sign in with Google |
| **Node.js 22 or newer** on your computer | Runs the setup commands |

Commands below go in a terminal, run from inside the project folder.

---

## 1. Get the code ready

1. Install **Node.js 22+** from nodejs.org, if you don't already have it.
2. Unzip the project and open a terminal in its folder.
3. Install the project's packages:

   ```bash
   npm install
   ```

4. Optional but recommended: put the folder in a new **private** GitHub repository, so you have history and a backup.

## 2. Connect to Cloudflare

1. Create a free account at **dash.cloudflare.com** if you don't have one.
2. Sign in from the terminal. A browser window opens; approve it.

   ```bash
   npx wrangler login
   ```

## 3. Create the database

1. Create it:

   ```bash
   npx wrangler d1 create mawalking-radio
   ```

2. It prints a `database_id`. Open **wrangler.jsonc** and paste that value in place of `REPLACE_WITH_ID_FROM_wrangler_d1_create`.
3. Create the tables:

   ```bash
   npm run db:migrate
   ```

## 4. Push-notification keys

1. Generate a key pair:

   ```bash
   npm run vapid
   ```

2. Copy the **first** value into wrangler.jsonc as `VAPID_PUBLIC_KEY`.
3. Store the **second** value (the line starting with `{`) as a secret:

   ```bash
   npx wrangler secret put VAPID_PRIVATE_JWK
   ```

   Paste the line when asked.

Don't change these keys later: everyone who turned on track alerts would have to turn them on again.

## 5. Email (sign-in codes and venue alerts)

1. Create a free account at **resend.com**.
2. Under **Domains**, add `mawalkingradio.app` and add the DNS records Resend shows you, wherever your domain's DNS is managed. Wait until Resend says **Verified**.
3. Under **API Keys**, create a key with "Sending access", then store it:

   ```bash
   npx wrangler secret put RESEND_API_KEY
   ```

4. In wrangler.jsonc, check these values:
   - `EMAIL_FROM`: the sender, which must be on the verified domain. `Mawalking Radio <no-reply@mawalkingradio.app>` is fine.
   - `ALERT_EMAIL`: where "new venue submitted" emails go.

Until email is set up, Google sign-in still works; the email-code option will show an error.

## 6. Google sign-in

1. Go to **console.cloud.google.com** and create a project (for example, "Mawalking Radio").
2. Open **APIs & Services → OAuth consent screen**:
   - Choose **External**.
   - Fill in the app name, a support email and the developer contact email.
   - Leave the scopes empty. Google sign-in only needs basic profile and email, which don't require Google's review.
   - When you're ready for everyone to sign in, click **Publish app**.
3. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Under **Authorized JavaScript origins**, add:
     - `https://app.mawalkingradio.app`
     - your workers.dev address from step 7 (you can add it after step 7)
     - `http://localhost:8787` (for local testing)
   - You don't need any redirect URIs.
4. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`) into wrangler.jsonc as `GOOGLE_CLIENT_ID`.

## 7. Choose admins, then deploy

1. In wrangler.jsonc, set `ADMIN_EMAILS` to the email address(es) that should see the admin panel, separated by commas. For example: `"you@gmail.com,partner@mawalkingradio.com"`.

   This is how admin works now: anyone who signs in (with Google or an email code) using one of these addresses is an admin. To add or remove an admin, edit this line and deploy again.

2. Deploy:

   ```bash
   npm run deploy
   ```

3. Wrangler prints your address, something like `https://mawalking-radio.<your-name>.workers.dev`. Open it on your phone.
4. Add that address to the Google **Authorized JavaScript origins** list (step 6.3).

## 8. Bring over your venues

1. Export the approved venues from the old Caffeine app. They're public, so no sign-in is needed:

   ```bash
   npm install --no-save @icp-sdk/core@4.1.1
   node scripts/export-caffeine-venues.mjs
   ```

2. Turn the export into SQL:

   ```bash
   npm run venues:sql
   ```

3. Load it into the new database:

   ```bash
   npx wrangler d1 execute mawalking-radio --remote --file venues-import.sql
   ```

Re-running these steps is safe: it updates venues instead of duplicating them.

The script lists any venues without a map location (the old app often saved 0,0). Fix those in **More → Admin panel → Approved → Edit** by entering a latitude and longitude. You can copy them from Google Maps: right-click the spot and click the numbers.

**Pending venues aren't included,** because the old app only shows them to its admin. If you need them, ask Caffeine's data tool to "export all venues as JSON". Save the result as `venues-export.json` and repeat steps 2 and 3; the import understands that format too.

## 9. Move to app.mawalkingradio.app

A Cloudflare custom domain needs your domain's DNS to be managed by Cloudflare.

1. **If mawalkingradio.app isn't on Cloudflare yet:**
   1. In the Cloudflare dashboard, choose **Add a domain** and enter `mawalkingradio.app`. Pick the Free plan.
   2. Cloudflare copies your existing DNS records. **Check that every record is there**, especially the ones for `www` (your AzuraCast station) and the Resend records from step 5. Add any that are missing.
   3. At the company where you registered the domain, change the nameservers to the two Cloudflare gives you.
   4. Wait for Cloudflare to say the domain is **Active**. This is usually under an hour, and can take up to a day.
2. In wrangler.jsonc, remove the `//` in front of the `"routes"` line.
3. Deploy again:

   ```bash
   npm run deploy
   ```

   Cloudflare creates the `app` DNS record and its HTTPS certificate for you.
4. Check that `APP_URL` in wrangler.jsonc is `https://app.mawalkingradio.app`. It's used in email links.
5. Make sure `https://app.mawalkingradio.app` is in Google's **Authorized JavaScript origins**.

## 10. Check that everything works

Do this on a real phone:

- [ ] The Live tab shows the current song, and Play starts the stream.
- [ ] The lock screen shows the song, and pause and play work from there.
- [ ] Schedule shows your AzuraCast shows in local time.
- [ ] Venues lists your imported venues, and "Near me" sorts them by distance.
- [ ] **More → Sign in → Continue with Google** works.
- [ ] Sign out, then sign in with an email code. The email arrives within a minute.
- [ ] **More** shows **Admin panel** for your admin email.
- [ ] Submit a test venue as a normal user. It appears under **Admin → Pending**, and an alert email arrives.
- [ ] Turn on **Track alerts**. Then **Admin → Alerts → Send me a test alert**: a notification appears.
- [ ] On iPhone: add the app to the Home Screen first, then open it from there to turn on alerts. Apple only allows web alerts for installed apps.
- [ ] Wait for the next song: an alert appears within about a minute of the song changing.

---

## Day-to-day

| Task | How |
|---|---|
| Approve or reject venues | More → Admin panel → Pending |
| Fix a venue's details or map location | Admin → Approved → Edit |
| See song requests | Admin → Requests |
| Pause track alerts for everyone | Admin → Alerts → switch off |
| Add or remove an admin | Edit `ADMIN_EMAILS` in wrangler.jsonc, then `npm run deploy` |
| See errors or logs | Cloudflare dashboard → Workers & Pages → mawalking-radio → Logs |
| Release a change | `npm test`, then `npm run deploy` |
| Back up the database | `npx wrangler d1 export mawalking-radio --remote --output backup.sql` |

## When to upgrade to Workers Paid (about $5/month)

The free plan is set up to stay within its limits:

- Track alerts go out to **35 devices per minute** (`PUSH_BATCH_SIZE`). That's roughly **140 devices per ~4-minute song**. With more subscribers than that, they take turns getting alerts, so nobody gets a stale alert for a song that's already over.
- The free plan allows 100,000 requests a day, and its database has a daily limit on reads and writes. A small station is far below both.

**Upgrade when:**
- **Admin → Alerts** shows more subscribed devices than about 140, and you want everyone to get every alert; or
- the Cloudflare dashboard shows you getting close to the daily limits.

After upgrading, set `PUSH_BATCH_SIZE` to `1000` in wrangler.jsonc and run `npm run deploy`. Nothing else changes.

## Troubleshooting

| Problem | What to check |
|---|---|
| "Google sign-in is for a different app" | `GOOGLE_CLIENT_ID` in wrangler.jsonc must match the Client ID in Google Cloud. |
| The Google button doesn't appear, or a popup error says "origin not allowed" | Add the exact address you're using (with `https://`) to Authorized JavaScript origins. Changes there can take a few minutes. |
| "We couldn't send the email" | The Resend domain must be **Verified**, `EMAIL_FROM` must use that domain, and `RESEND_API_KEY` must be set (`npx wrangler secret list`). |
| You signed in but don't see Admin panel | The email you signed in with must be listed in `ADMIN_EMAILS` (capital letters don't matter). Deploy again after editing. |
| Track alerts toggle is missing on iPhone | Add the app to the Home Screen and open it from there. |
| "Track alerts aren't set up on the server yet" | `VAPID_PUBLIC_KEY` is still the placeholder. Redo step 4, then deploy. |
| Alerts stopped | Admin → Alerts: check the switch is on, then use **Check for new track now**. Cloudflare Logs show any push errors. |
| A venue doesn't show under "Near me" | It has no map location. Admin → Approved → Edit → enter latitude and longitude. |
