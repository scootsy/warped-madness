# Warped Madness

A two-player bracket game for settling which song is best. Each player builds one half
of the bracket with real songs from Apple Music, then picks every winner on the *other*
player's half. The two Final Four winners meet in the Debate Room, where the champion is
crowned by concession, a guest judge, or the numbers.

It runs as one small Docker container on your Unraid server and installs on an iPhone
like an app.

> The original plan is in [`docs/BUILD_BRIEF.md`](docs/BUILD_BRIEF.md). What was tested
> and why things were built the way they were is in [`docs/SPIKES.md`](docs/SPIKES.md).

---

## What it does

- **Bracket sizes:** 64 (default), 32 or 16 songs. Always four regions; each player builds
  two of them.
- **Seven phases:** Setup (coin flip for halves) → Draft → Seeding → Lock & Reveal →
  Picks → Championship → Wrap-up.
- **Apple Music search** with 30-second previews and "Open in Apple Music" links. You can
  also paste an Apple Music song link. Explicit versions are found even though Apple's
  free search hides them (details in `docs/SPIKES.md`).
- **Auto-seeding by popularity** in an S-curve: your two most popular songs become the two
  1 seeds, the next two the 2 seeds, and so on. Seeds you place by hand can be kept.
  Numbers come from Deezer (no key needed), Last.fm and YouTube (free keys, optional), or
  a blend.
- **House rules:** artist cap, Blind Draft, duplicate rule (first one in keeps it, or a
  coin flip at reveal), live or sealed picks, and how the champion is crowned.
- **Live:** both phones update as soon as the other player does anything.
- **Take turns, on your own time:** a notification tells you when it's your move, and a
  **Nudge** button lets you poke the other player (by notification or by text) when the
  bracket is waiting on them.
- **Extras:** hot takes, reactions, "robbed!" protests, listen-offs, a song ideas drawer,
  a zoomable full bracket, a TV mode for the big screen, a spectator link, a guest judge
  link, a shareable bracket image, a bracket file export, end-of-bracket stats and
  rematches with the halves swapped.

**Not built yet (and why):**

- **Apple Music playlist export.** This needs a paid Apple Developer account ($99/year).
  The brief said paid things stay optional, so it was left out.
- **Importing a bracket file back in.** The export works; there is no import screen yet.

---

## How sign-in works

There are no passwords or email sign-ups. It's built for you and your opponent.

1. **First time:** open the app and you'll see a setup page. Enter your name, pick a PIN
   (4–8 digits) and type the **setup code**: the `ADMIN_CODE` you put in the compose file.
   That makes you the owner.
2. **Your opponent:** when you create a bracket you get an **invite link**. Send it; they
   pick a name and a PIN and they're in.
3. **Another device:** sign in with your name and PIN. Or, on a device that's already
   signed in, go to **Me → Sign in another device** for a 6-character code (lasts 15
   minutes, works once).
4. **Forgot a PIN?** The owner can make a one-time recovery link for any player under
   **Me** (lasts 24 hours).

If you leave `ADMIN_CODE` empty, the app makes one up and prints it in the container's log
(Unraid → Docker → click the icon → Logs).

---

## Deploying on Unraid

You only do this once. After that, updates are one click.

### What you need

- Your Unraid server with Docker.
- Nginx Proxy Manager and your Cloudflare DNS for scootsy.club (both already set up).
- A subdomain for the app. These steps use **warped.scootsy.club** as an example; use
  whatever name you like.

### Step 1: Pick your settings

Open [`docker-compose.yml`](docker-compose.yml) and change the lines marked **CHANGE ME**:

| Setting | What to put |
| --- | --- |
| `ADMIN_CODE` | Any word or phrase only you know. You type it once, on the setup page. |
| `PUBLIC_URL` | The full address, e.g. `https://warped.scootsy.club` |
| `LASTFM_API_KEY` | Optional. See "Free popularity keys" below. |
| `YOUTUBE_API_KEY` | Optional. See "Free popularity keys" below. |
| Port `8080:8080` | Change the **left** number if 8080 is already used on your server, e.g. `8095:8080`. |

Your data is stored in `/mnt/user/appdata/warped-madness`, so it survives updates and is
included in your normal appdata backups.

### Step 2: Start the container

**With Dockhand:** create a new stack (call it `warped-madness`), paste in the contents
of `docker-compose.yml` with your changes, and deploy it. Dockhand pulls the image and
starts it.

**Or with Unraid's Compose Manager plugin:** add a new stack, paste the same file in as
its compose file, and start the stack.

(Button names vary between versions of these tools, so look for the equivalent of
"create stack" and "deploy/up".)

Check it's running: open `http://YOUR-UNRAID-IP:8080/api/health` in a browser. You should
see `{"ok":true}`.

> **If the image won't download** ("denied" or "unauthorized"): the image is published by
> GitHub automatically, and GitHub sometimes marks a new image *private*. Fix: on GitHub
> go to your profile → **Packages** → **warped-madness** → **Package settings** → **Change
> visibility** → **Public**. Then deploy again.

### Step 3: DNS in Cloudflare

If you already have a wildcard record (`*.scootsy.club`) pointing at your home, skip this.
Otherwise, in Cloudflare → scootsy.club → **DNS** → **Add record**: add the same kind of
record your other subdomains use (usually a **CNAME** named `warped` pointing to
`scootsy.club`), with the same proxy setting (orange or grey cloud) your other apps use.

### Step 4: Nginx Proxy Manager

1. **Hosts → Proxy Hosts → Add Proxy Host.**
2. **Details tab:**
   - Domain names: `warped.scootsy.club`
   - Scheme: `http`
   - Forward hostname / IP: your Unraid server's IP (e.g. `192.168.1.50`)
   - Forward port: `8080` (or the left-hand port you chose)
   - Turn on **Block Common Exploits** and **Websockets Support**.
3. **SSL tab:** choose your existing certificate (or **Request a new SSL certificate**),
   then turn on **Force SSL** and **HTTP/2 Support**.
4. Save.

Live updates use a long-lived connection. The app tells Nginx not to buffer it, so nothing
extra is needed in the Advanced tab.

> **Cloudflare tip:** if you use the orange cloud and live updates feel slow, it's
> usually Cloudflare holding the stream. The app also refreshes every 30 seconds and
> whenever you switch back to it, so nothing gets lost either way.

### Step 5: First run

1. Open `https://warped.scootsy.club` and complete the setup page with your `ADMIN_CODE`.
2. Create a bracket and send the invite link to your opponent.

### Install it on an iPhone

Open the site in **Safari** → tap **Share** → **Add to Home Screen**. It opens full-screen
like an app. (It must be the `https://` address; installing needs HTTPS.)

### Turn on notifications

Each player does this once on each phone or computer they want notified on.

- **iPhone or iPad:** install the app first (above), open it **from the Home Screen icon**
  and sign in there. Then tap **Turn on notifications** on the bracket page (or on the
  **Me** page) and allow them. Apple only allows this for Home Screen apps, on iOS 16.4
  or newer.
- **Android, Mac or PC:** open the site and tap **Turn on notifications**.

The **Me** page has a **Send a test** button to check it works.

**Who gets told what:** you're notified when the other player joins, flips the coin, opens
the draft, locks their half, finishes their picks or posts in the Debate Room, when it's
your turn, and when a champion is crowned. You're never notified about your own moves.

**Nudge:** when the bracket is waiting on the other player, a **Nudge** button appears at
the top of the bracket. It sends them a notification saying what they still need to do,
or, if they haven't turned notifications on, opens your phone's share sheet so you can
text them a link. You can nudge once every 10 minutes. It's hidden when the next step is
one either of you can take, such as flipping the coin.

Notifications need no account or key: the app creates its own signing keys on first start
and keeps them in its database. If you ever delete the database, everyone just turns
notifications on again.

### Updating

New versions are built automatically whenever code lands on the `main` branch.

- **Dockhand** or **Compose Manager:** open the stack and use its pull/update option, then
  redeploy (start) the stack again so it uses the new image.

Your brackets are kept because they live in the appdata folder.

### Backups

The app copies its database to `/mnt/user/appdata/warped-madness/backups` every 6 hours
and keeps the last 7. Any bracket can also be exported as a file from its **More** tab.

---

## Free popularity keys (optional)

Auto-seeding works without any keys using Deezer's numbers. Adding these gives you more
sources and a better blend. Both are free.

**Last.fm** (play counts from scrobbles):

1. Make a free account at last.fm.
2. Go to <https://www.last.fm/api/account/create>, fill in an application name (anything)
   and submit.
3. Copy the **API key** (not the "shared secret") into `LASTFM_API_KEY`.

**YouTube** (view counts):

1. Go to <https://console.cloud.google.com/> and create a project (any name).
2. **APIs & Services → Library**, search for **YouTube Data API v3** and click **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key.** Copy it into
   `YOUTUBE_API_KEY`.
4. Optional but sensible: edit the key and restrict it to "YouTube Data API v3".

Google's free allowance covers about 100 song lookups a day. The app stops at 90 and
remembers every result, so you won't be charged; it just waits for the next day.

After adding keys, redeploy the stack.

---

## All settings

| Variable | Default | What it does |
| --- | --- | --- |
| `ADMIN_CODE` | made up and logged | Setup code for creating the owner account |
| `PUBLIC_URL` | — | Public address, used in invite and share links |
| `LASTFM_API_KEY` | — | Enables Last.fm numbers |
| `YOUTUBE_API_KEY` | — | Enables YouTube numbers |
| `APPLE_STOREFRONT` | `us` | Apple Music country for search |
| `PORT` | `8080` | Port inside the container |
| `DATA_DIR` | `/data` | Where the database lives inside the container |
| `PUID` / `PGID` | `99` / `100` | User the app runs as (Unraid's `nobody:users`) |
| `APPLE_RATE_PER_MINUTE` | `20` | Limit on calls to Apple's search |
| `YOUTUBE_SEARCHES_PER_DAY` | `90` | Limit on YouTube searches |
| `LOG_REQUESTS` | off | Set to `1` to log every web request |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | made up and saved | Notification signing keys. Only set these to bring keys over from another install |
| `VAPID_SUBJECT` | `PUBLIC_URL` | Contact address sent to push services (a `mailto:` or `https:` address) |

---

## For developers

Node 22, TypeScript, Fastify, SQLite (better-sqlite3), React 19 and Vite. One
`package.json`; code lives in `src/shared` (bracket rules, used by both sides),
`src/server` and `src/web`.

```
npm install
npm run dev        # API on :8080, web app on :5173 with hot reload
npm test           # unit tests and a full two-player API walk-through
npm run typecheck
npm run build      # dist/web and dist/server
npm start          # serve the built app on :8080
```

Copy `.env.example` to `.env` for local settings. Never commit `.env`.

- `npm run spike` checks the live Apple Music and popularity sources against known songs.
- `tests/e2e/two-player.cjs` plays a whole bracket in a real browser on two emulated
  iPhones and saves screenshots. Start the server first, then:
  `BASE=http://localhost:8080 ADMIN_CODE=yourcode OUT=./shots npx tsx tests/e2e/two-player.cjs`
  (it uses the live Apple API and expects a fresh, empty data folder).
- `tests/e2e/notifications.cjs` checks notifications and nudges the same way, also on a
  fresh data folder:
  `BASE=http://localhost:8080 ADMIN_CODE=yourcode OUT=./shots npx tsx tests/e2e/notifications.cjs`
