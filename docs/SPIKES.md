# M0 spikes and technical decisions

The brief asked for the API constraints to be checked first and for each technical
choice to be explained in plain language with its trade-offs. This is that write-up.

Spikes were run in December 2026 from a US network. Re-run them any time with
`npm run spike` (it checks the brief's test songs plus two explicit tracks).

---

## Spike 1: Apple Music search (iTunes Search API)

**Result: works, with one important workaround.**

All four test songs from the brief come back from the US storefront, along with their
live, re-recorded, compilation and remaster versions:

| Search | Original found | Other versions seen |
| --- | --- | --- |
| Until the Day I Die (Story of the Year) | Page Avenue, 2003 | 10 Year Version, Live in the Lou, compilations |
| Cute Without the E (Taking Back Sunday) | Tell All Your Friends, 2002 | Remastered, 20th Anniversary, a remix |
| Welcome to My Life (Simple Plan) | Still Not Getting Any, 2004 | Single, 20th Anniversary, an unrelated 2026 song with the same name |
| Smile in Your Sleep (Silverstein) | Discovering the Waterfront, 2005 | Remix, Live at El Macambo, Redux re-recording, a lullaby cover |

**Explicit tracks: the reported problem is real.** Searching for "Dead!" by My Chemical
Romance from the US storefront returns only the *clean* version; another storefront (UK)
left it out entirely. Trying another storefront doesn't fix it.

**What does work:** looking up an artist's catalog (`lookup?id=<artistId>&entity=song`)
*does* return the explicit tracks. So the app searches normally, then also looks up the
catalogs of the top one or two artists in the results, finds explicit versions of the
same songs, and slips them in just above their clean twins (marked "Explicit version").
Spike results:

- "Dead!": explicit original, explicit deluxe and explicit 10th anniversary versions
  recovered, shown above the clean one.
- "I'm Not Okay (I Promise)": explicit album version, compilation versions and a live
  version recovered.

**Trade-offs:** this costs one or two extra calls per search, so it shares the same
limiter (20 calls a minute, Apple's documented guideline) and every result is cached for
6 hours. If Apple ever closes this gap too, search still works; you'd just see clean
versions, and a pasted Apple Music link to the explicit version still resolves by ID.

**Version labels:** each result is tagged Live, Acoustic, Remaster, Re-recorded, Demo,
Remix, Instrumental, Cover/Tribute, Single, EP, Deluxe, Compilation, Clean or Explicit,
so the right recording is easy to pick.

**Duplicates across versions:** "Smile in Your Sleep" and "Smile in Your Sleep (Live…)"
count as the same song for the duplicate rule, because version words, "feat." credits
and text after " - " are ignored when comparing titles.

## Spike 2: Popularity numbers

| Source | Key needed | Tested here | Notes |
| --- | --- | --- | --- |
| **Deezer** | No | Yes, works | Gives a "rank" number for each track. Good for ordering, not a real play count. |
| **Last.fm** | Free key | **No key was available, so not live-tested** | Real scrobble play counts. Code follows Last.fm's documented `track.search` / `track.getInfo`. |
| **YouTube** | Free key | **No key was available, so not live-tested** | View counts of the matched video. A search costs 100 of the 10,000 free daily units, so the app caps itself at 90 searches a day and caches every match. |

Deezer numbers for the spike songs: Until the Day I Die 452K, Cute Without the E 482K,
Welcome to My Life 311K, Smile in Your Sleep 422K, Dead! 564K, I'm Not Okay 678K.

> **Honest gap:** the Last.fm and YouTube code is written against their documented APIs
> but has not run against the real services. When keys are added, run `npm run spike`
> and check the numbers look sensible, then report anything odd.

**Matching:** each source returns several candidates. They're scored on title and artist
match, and penalized for "live", "cover", "karaoke", "reaction" and so on. The best
candidate wins, and the player can open the match, see the alternatives, pick another, or
paste a YouTube or Last.fm link.

**Blend (the default):** sources count different things (views vs. scrobbles vs. rank),
so raw numbers can't be added. Instead, each song gets a percentile *within that
player's own songs* for each source, and those are averaged: Last.fm and YouTube weigh 1,
Deezer 0.5 because its rank is the roughest. A song missing from one source is averaged
over the ones it has. Cards always show a real number with its source (e.g. "41.2M
YouTube views"), never the blended score.

---

## Decisions

### Framework, language and structure

**Choice:** TypeScript everywhere. React for the app and a small Node server (Fastify),
in one project. The bracket rules live in one shared folder that both sides use, so the
phone and the server can never disagree about who plays whom.

*Why:* one language, one build, one container. *Trade-off:* not the lightest stack, but
the most common, so it's easy to get help with later.

### Database and storage

**Choice:** SQLite, a single file in `/mnt/user/appdata/warped-madness`. Album art is
cached next to it, and automatic backups go in `backups/` (every 6 hours, last 7 kept).

*Why:* nothing to install or babysit, and it backs up with the rest of your appdata.
*Trade-off:* only one server can use it, which is fine for a two-player app.

### Live sync

**Choice:** Server-Sent Events, a one-way "something changed" ping from server to
phone. The phone then reloads the bracket. It also reloads when you come back to the app
and every 30 seconds as a safety net.

*Why:* simpler than WebSockets, works through Nginx Proxy Manager with no extra config
(the app tells Nginx not to buffer), and iPhones pausing background tabs can't leave you
stuck on old data. *Trade-off:* reloading the whole bracket is wasteful in theory; in
practice it's a few kilobytes.

### Sign-in

**Choice:** name + PIN, with invite links for the second player, one-time codes to add
another device, and owner-made recovery links. The very first account needs the setup
code (`ADMIN_CODE`).

*Why:* your opponent can join from a text message with no account on your server.
*Alternatives considered:*

- **Authentik:** great for you, but your opponent would need an account on your
  server.
- **Passkeys:** a nicer fit for iPhone, but fiddly to recover when a phone changes.

PINs are hashed (scrypt) and guessing is rate-limited. Sessions use secure, http-only
cookies.

### Apple Music route

**Choice:** the free iTunes Search API, plus the artist-catalog workaround for explicit
tracks (see Spike 1). The paid Apple Music API was not used. *Trade-off:* no playlist
export, which needs the paid route. Everything else in the brief works for free.

### Popularity

**Choice:** Deezer always (free, no key), Last.fm and YouTube when keys are present,
blended by percentile (see Spike 2). Each bracket can instead use one source only.

### Design system, fonts and animation

**Choice:** a dark "stage pass and setlist" look. Pink for Player 1, cyan for Player 2,
acid yellow for actions, gold for the champion. Fonts: **Anton** for big headlines,
**Inter** for reading, **Permanent Marker** for hot takes. All fonts are bundled with the
app, so nothing loads from Google. Motion (the animation library) handles the coin flip,
the reveal, upset stamps and the crown, with confetti on the champion. Everything calms
down if the phone has "Reduce Motion" turned on.

### Bracket image export

**Choice:** drawn in the browser on a canvas, using the same layout code as the zoomable
bracket and TV mode. On iPhone it opens the share sheet (straight to Messages); elsewhere
it downloads a PNG. *Why:* no server-side browser needed, and it looks identical to the
app.

### Delivering the container to Unraid

**Choice:** GitHub Actions builds the Docker image on every push to `main` and publishes
it to GitHub Container Registry as `ghcr.io/scootsy/warped-madness:latest`. Unraid (via
Dockhand or Compose Manager) pulls it with the provided `docker-compose.yml`. The
container runs as Unraid's usual `nobody:users` (99:100) and fixes the appdata folder's
ownership on start, and Docker checks its health every 30 seconds.

*Why:* you never need to build anything on Windows. *Trade-off:* GitHub may mark a
newly published image private. The README shows the one-time fix.

### Notifications and nudges

Standard Web Push, sent from the server with the `web-push` library. It's free, needs no
account, and is the only kind of push an iPhone allows for a web app (iOS 16.4+, Home
Screen apps only). The server makes its signing keys (VAPID) on first start and saves them
in the database. It only sends to the push services of Apple, Google, Mozilla and
Microsoft, and drops a device as soon as its push service says it's gone. Each move queues
its notifications inside the same database change, and they're sent only if the change
succeeds. A nudge falls back to a text (share sheet or `sms:` link) when the other player
has no notifications turned on.

*Why:* this works for two people thousands of miles apart without either keeping the app
open. *Trade-off:* on iPhone, each player must install the app to the Home Screen first.

### Testing

- **Unit tests** for bracket rules: pairings, regions and halves, round names, pick
  cascades, round-by-round picking, S-curve seeding, pinned seeds, song matching and link
  parsing.
- **API walk-through:** a whole two-player bracket played through the real server in
  memory, covering setup, joining, Blind Draft, the artist cap, duplicates, lock and
  reveal, sealed picks, concession, admin tools, rematch, the spectator view and sign-in.
- **Browser test** (`tests/e2e/two-player.cjs`): two emulated iPhones play a real
  16-song bracket against live Apple search, taking screenshots of every phase, plus
  desktop, TV mode and the exported image. This caught several real bugs before release,
  including a blank screen on newer Chrome versions.
- **Notification tests** (`tests/push.test.ts`): who gets told about each move (never
  yourself), the nudge wording, its 10-minute limit and when it's refused, dropping dead
  devices, and a real encrypted payload decrypted again to prove the encryption is right.
  A browser run also checked the prompt (desktop and iPhone), turning notifications on and
  off, both nudge sheets, the Me page, and the app showing a delivered notification.
- **Live spike** (`npm run spike`) for the outside services.
- **Docker image:** built and run locally. It served the app, passed its health check,
  ran as user 99 and wrote its database as 99:100 into a folder Docker had created as root.

## Not verified here

- Last.fm and YouTube against the real services (no keys were available).
- The app on a physical iPhone. It was tested in emulated iPhone browsers only. Worth
  checking: Add to Home Screen, previews playing, and the image share sheet.
- Nginx Proxy Manager and Cloudflare in front of it: the settings in the README are
  standard, but they haven't been tried against your setup.
- A notification actually arriving on a phone. The server reached Google's push service
  from here (Google rejected the made-up test device, which is the expected answer), but
  no real phone was available. Apple's push service wasn't tried at all. Use **Send a
  test** on the Me page after installing.
