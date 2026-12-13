# Warped Madness: Bracket App Build Brief

Dec 13, 2026 · @Scott Senior

## Overview

Warped Madness is a two-player, 64-song bracket for settling the best songs of the pop punk, emo, screamo, and post-hardcore scene: Story of the Year, Taking Back Sunday, Simple Plan, Silverstein, and everything around them. Each player builds one half of the bracket, then picks every winner on the other player's half. The two side champions meet in a final that the players settle by debate.

The two players are the owner and his brother. Names, the bracket title, and the topic are set per bracket, so later brackets (rematches, other genres) run on the same app.

What success looks like:

- Both players can run a full bracket from their phones, start to finish, without help.
- Every song opens the correct track in Apple Music with one tap.
- Building the bracket is as fun as picking it: search, previews, seeding, and the reveal all feel like a polished music app.
- The final always ends up as one player's song against the other's, which is the point of the debate.

## Delivery format and hosting

Build a self-hosted, mobile-first web app that installs to the iPhone home screen (a progressive web app), runs as a Docker container on the owner's Unraid server, and is exposed through his existing reverse proxy.

Why this format: two people on two phones need one shared, live bracket, so a server is required either way. A web app needs no App Store, works on any device, and opens Apple Music links in the Music app natively. A native iOS app would add signing and distribution work with no benefit for two users.

Hosting environment:

- Unraid server running Docker. The owner deploys compose stacks through Dockhand and the Unraid UI.
- Nginx Proxy Manager with Cloudflare DNS terminates HTTPS. The app gets its own subdomain under the owner's domain, scootsy.club.
- App data lives in a mounted volume under /mnt/user/appdata/, so it survives container updates and is easy to back up.
- API keys and secrets come from environment variables and are never committed.
- The app must work behind a TLS-terminating reverse proxy, including forwarded headers and any long-lived connections used for live updates.
- Features that require a secure context (service worker, home screen install, crypto.randomUUID, clipboard) must not break the app if it is opened over plain HTTP on the local network. Either degrade gracefully or redirect to the HTTPS address.
- An identity provider already exists if wanted: Authentik (OIDC) at sso.scootsy.club, federated through Plex.

The project lives in its own Git repository, with this brief committed alongside the code. The build produces a container image the owner can deploy on Unraid.

## Game rules and bracket structure

The bracket has four regions of 16 songs. Each player owns two regions (one half), and each player picks every winner on the other player's half.

- **Size:** chosen at setup. 64 songs is the default; 32 and 16 are also offered. There are always four regions, split evenly between the two halves.
- **Halves:** the left half (Regions 1 and 2) is entered and seeded by one player. The right half (Regions 3 and 4) belongs to the other. Halves are assigned at setup by an animated coin flip or chosen manually.
- **Region names:** editable, with fun defaults.
- **First round pairings** within each region follow the standard order: 1 v 16, 8 v 9, 5 v 12, 4 v 13, 6 v 11, 3 v 14, 7 v 10, 2 v 15. Smaller brackets scale the same pattern down.
- **Picking:** each player picks every matchup on the other half, through that half's semifinal. The left half's champion is one of Player A's songs, chosen by Player B. The right half's champion is one of Player B's songs, chosen by Player A.
- **Championship:** the two half champions meet in the final, which the players settle in the Debate Room.
- **Artist cap:** the maximum number of songs per artist per player is set at setup (for example 1, 2, 3, or no limit).
- **Duplicates:** the same song cannot appear on both halves. A different version of the same song (live, acoustic, remaster, re-recording) counts as the same song. How a cross-half duplicate is resolved is set at setup: first one entered keeps it, or a coin flip at the reveal where the loser picks a replacement.
- **Blind Draft:** a setup option that hides each half from the other player until both have locked.

&#91;embedded content: who builds and who judges each half\]

The final is always one of Player A's songs against one of Player B's, each chosen by the other player.

## Player flow by phase

A bracket moves through seven phases in order, and the app always shows each player where things stand and what is waiting on whom.

1. **Setup**
   - The owner creates the bracket: title, size, player names, and rules (artist cap, Blind Draft, duplicate rule, pick visibility, championship method).
   - Halves are assigned by coin flip or by hand.
   - The second player joins from an invite link.
2. **Draft (song entry)**
   - Each player fills their two regions using search-as-you-type against the Apple Music catalog.
   - Results show artwork, title, artist, album, release year, an explicit badge, and a play button for the 30-second preview.
   - Choosing a result saves the song with its Apple Music link. Every saved card has a one-tap Open in Apple Music button.
   - Results make the version clear (album, single, live, remaster, clean) so players can pick the recording they mean.
   - Fallback: paste an Apple Music share link and the app resolves it.
   - Progress per region (for example 11 of 16), plus live warnings for the artist cap and duplicates.
   - Songs can be edited, swapped, and moved between the player's own two regions until the half is locked.
3. **Seeding**
   - Manual: drag to order seeds 1 to 16 within each region.
   - Auto-seed: one tap ranks the player's songs by popularity and spreads them across their two regions in an S-curve. The overall top two become the two 1 seeds, the next two become the two 2 seeds, and so on.
   - Hybrid: auto-seed, then adjust by hand. Each card shows its popularity number and source, and whether its seed was set manually or automatically.
4. **Lock and reveal**
   - Each player locks their half. A player can unlock until the other player also locks; after that only the owner's admin override can reopen it.
   - When both halves are locked, a reveal sequence fills the full bracket region by region. In Blind Draft, cross-half duplicates surface here and are resolved by the setup rule.
5. **Picks**
   - Each player works through the other half round by round on a head-to-head matchup screen: two song cards, artwork, seeds, popularity, preview buttons, and tap to advance.
   - A listen-off button plays a short clip of each song back to back.
   - Each pick can carry an optional one-line hot take, visible to the other player.
   - The half's owner can react to picks made on their songs (emoji or a "robbed" protest) but cannot change them.
   - An upset badge marks any lower seed that advances, and Cinderella runs are tracked.
   - Picks stay editable until the picker finalizes their half.
   - Pick visibility is set at setup: live (picks appear for the other player as they land) or sealed (both halves revealed together, round by round, once both are done).
6. **Championship**
   - The Debate Room shows both finalists side by side with previews, Apple Music links, and each song's path through the bracket, including the hot takes made along the way.
   - Both players post arguments in a thread.
   - The champion is crowned by the method chosen at setup: one player concedes, a guest judge votes from a share link, or a popularity tiebreaker.
   - A champion screen celebrates the winner.
7. **Wrap-up**
   - Export the final bracket as an image for the group chat.
   - Stats: upsets by each picker, chalk versus chaos, deepest Cinderella run, most represented artist, average release year per half, oldest and newest song.
   - Archive the bracket and start a rematch or a new one.

## Apple Music integration

Every song is chosen from the Apple Music catalog and stores a music.apple.com link that opens the track in the Music app on iPhone and in the web player elsewhere.

Requirements:

- Search by song or artist as the player types.
- Store per song: Apple catalog ID, title, artist, album, release year, artwork, preview URL when available, explicit flag, and the Apple Music URL.
- Links are normalized music.apple.com links so iOS hands them to the Music app.
- Previews play in the app, one at a time.
- A paste-a-link fallback resolves any Apple Music share link to the same stored record.
- Catalog results are cached. A finished bracket never depends on a live API call to display.

Options and known constraints as of December 2026 (verify these first):

- **iTunes Search API:** public and keyless. It returns track metadata, artwork, a 30-second preview URL, and an Apple Music link. Apple's documentation puts the limit at roughly 20 calls per minute and recommends caching. ([source](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/Searching.html))
- **Explicit tracks:** developers have reported since late September 2025 that this API stopped returning explicit tracks from the US storefront. A lot of this genre is released in explicit versions, so test with explicit songs early. Possible workarounds include another storefront, lookup by ID, or the Apple Music API. ([source](https://developer.apple.com/forums/thread/802700))
- **Apple Music API (MusicKit):** fuller catalog search and the only route to creating Apple Music playlists, but it needs a developer token from a paid Apple Developer Program membership. ([source](https://developer.apple.com/documentation/applemusicapi))

Which route to use, or a combination, is the builder's call.

## Popularity-based auto-seeding

Auto-seed ranks each player's songs by a public popularity number. No official API exposes Spotify stream counts, so the realistic sources are YouTube view counts and Last.fm play counts.

Requirements:

- One tap auto-seeds a player's half. Manual seeding always wins over the automatic result.
- Each card shows its number and source, for example "41.2M YouTube views."
- The app matches each song to the right YouTube video or Last.fm track (official video or artist upload, not covers or live clips), shows the match, and lets the player swap it if it is wrong.
- Numbers are cached with the date they were fetched, with a manual refresh.
- Seeds are distributed across the player's two regions in an S-curve.
- Whether to use one source or a normalized blend is the builder's call.

Source notes as of December 2026:

- **YouTube Data API v3:** a view count lookup costs 1 unit against a default of 10,000 units a day. Search now has its own quota bucket with a default of 100 calls a day, and a full 64-song bracket needs up to 64 searches, so matches must be cached rather than searched again. Needs a Google Cloud API key. ([source](https://developers.google.com/youtube/v3/determine_quota_cost))
- **Last.fm API:** track.getInfo returns listener and play counts for a track with a free API key and no user sign-in. Counts reflect Last.fm users only. ([source](https://www.last.fm/api/show/track.getInfo))
- **Spotify Web API:** has never exposed stream counts. Its 0 to 100 popularity field was removed for Development Mode apps created after February 2026, Development Mode now requires the app owner to pay for Premium, and the December 2026 Personal tier update did not bring popularity back. Not a dependable source. ([source](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security), [source](https://developer.spotify.com/personal/documentation/web-api/references/changes/december-2026))

## Look, feel, and interaction

The app should feel like a polished music app first and a bracket second: dark, built around album art, fast, and satisfying to tap through on a phone.

- **Mobile first:** iPhone Safari and the home screen install are the primary targets. Desktop works too.
- **Visual direction:** dark theme, album art as the main visual, bold display type. Nods to the scene era (gig posters, zines, stage passes) are used sparingly so the result reads sleek rather than costume. The builder owns the design system.
- **Song cards:** artwork, title, artist, seed badge, popularity, preview button, Open in Apple Music. Card accents can take their color from the album art.
- **Bracket on a phone:** a 64-song bracket does not fit a phone screen, so offer a region view with swipe between regions, a zoomable full-bracket view, and a tap into any matchup. On a large screen, show the whole bracket at once.
- **Motion:** winners slide into the next round, upsets get a stamp, the reveal plays region by region, and the champion gets a celebration. Honor the device's reduced-motion setting.
- **Audio:** one preview plays at a time with a clear playing state. Playback starts only on a tap, as iOS requires.
- **Broadcast mode (later milestone):** a big-screen presentation view for watching the reveal and the championship together on a TV.
- **Accessibility:** readable contrast, thumb-sized tap targets, and screen reader labels on cards and matchups.

## Permissions, data, and live sync

The app enforces who can do what in each phase, and each player sees the other's changes without refreshing.

| Phase | On your own half | On the other player's half |
| --- | --- | --- |
| Draft | Add, edit, remove, and move songs | View, or hidden under Blind Draft |
| Seeding | Seed by hand or auto-seed | View, or hidden under Blind Draft |
| Lock | Lock; unlock until the other player locks | See lock status |
| Picks | Watch picks land (or wait for the sealed reveal) and react | Make every pick and add hot takes |
| Championship | Argue, concede, or invite a guest judge | Argue, concede, or invite a guest judge |

- **Owner admin:** the owner can roll a bracket back one phase or fix a mistake. Every action is logged.
- **Identity:** each player has their own sign-in, and nothing can be edited without one. The second player may not have an account on the owner's server.
- **Spectators:** an optional read-only share link, which can carry a single guest judge vote for the championship.
- **Data the app keeps** (the builder owns the schema): bracket (title, size, rules, phase), players, regions (name, half, owner), song entries (Apple Music data, popularity values with source and fetch date, seed, region), matchups (round, slot, both songs, winner, picker, hot take), reactions, debate posts, and an activity log.
- **Live sync:** a change by one player appears for the other within a couple of seconds.
- **Export and backup:** any bracket can be exported as a file, and all data sits in the appdata volume.
- **Notifications (later milestone):** a nudge when the other player locks, finishes a round, or posts a hot take. Web push on iPhone works only when the app has been added to the home screen.

## Roadmap

Build in six milestones. Each one ends with something both players can use on their phones, and each is done when its checklist passes.

### M0: Foundation

- [ ] Repository, local development setup, container image, and compose file
- [ ] Deployed on Unraid behind Nginx Proxy Manager over HTTPS at its own subdomain
- [ ] Installs to the iPhone home screen and opens full screen
- [ ] Two player identities work, and the second player can join from an invite
- [ ] Spike confirms Apple Music search returns the right tracks, including explicit versions, for a test list such as "Until the Day I Die" (Story of the Year), "Cute Without the 'E' (Cut from the Team)" (Taking Back Sunday), "Welcome to My Life" (Simple Plan), and "Smile in Your Sleep" (Silverstein)
- [ ] Spike confirms the chosen popularity source returns numbers for the same test list within quota

### M1: Setup and Draft

- [ ] Bracket setup with title, size, names, and rules
- [ ] Coin flip or manual assignment of halves
- [ ] Apple Music search with artwork, previews, explicit badges, and version details
- [ ] Paste-a-link fallback
- [ ] Region progress, artist cap warnings, and duplicate warnings
- [ ] Every saved song opens the correct track in Apple Music with one tap

### M2: Seeding, lock, and reveal

- [ ] Drag-to-seed within regions and moving songs between a player's own regions
- [ ] Auto-seed with S-curve distribution, visible numbers and sources, and match correction
- [ ] Lock and unlock rules, with owner admin override
- [ ] Blind Draft and the region-by-region reveal
- [ ] Cross-half duplicate resolution at the reveal

### M3: Picks

- [ ] Head-to-head matchup screen with previews and the listen-off
- [ ] Picking allowed only on the other player's half, round by round
- [ ] Hot takes, reactions, upset badges, and Cinderella tracking
- [ ] Region view, zoomable full bracket, and large-screen full bracket
- [ ] Live and sealed pick visibility
- [ ] Live sync between both players

### M4: Championship and wrap-up

- [ ] Debate Room with both finalists, their paths, and an argument thread
- [ ] All three crowning methods, including the guest judge share link
- [ ] Champion screen
- [ ] Final bracket image export and end-of-bracket stats
- [ ] Archive, rematch, and new bracket

### M5: Extras

- [ ] Broadcast mode for a TV
- [ ] Push notifications
- [ ] A song ideas drawer during the Draft
- [ ] Apple Music playlist export of the whole bracket (only if the Apple Music API route is in place)

## Decisions left to the builder

The builder chooses the technical approach. Before writing code, propose the choices below in plain language with the trade-offs, and run the M0 spikes, since the API constraints above can change.

- Framework, language, and project structure
- Database and storage
- Live sync mechanism
- Identity approach: per-player invite links, passkeys, PINs, or the existing Authentik provider, keeping sign-in easy for a second player who may have no account on the owner's server
- Apple Music route: iTunes Search API, Apple Music API, or both
- Popularity source or blend, and how numbers are normalized
- Design system, fonts, and animation approach
- How the bracket image is rendered for export
- How the container image is built and delivered to Unraid
- Testing approach

Working constraints:

- The owner is not a developer and directs the work in plain language. Explain choices simply, and give step-by-step deploy instructions he can follow.
- The owner runs commands from Windows (cmd), not a Unix shell. Deployment steps should go through the Unraid UI, a Dockhand compose stack, or Windows-friendly commands.
- Core features must work with free API access. Anything paid, such as an Apple Developer Program membership, stays optional.
- No secrets in the repository.

Out of scope: public sign-ups, more than two players per bracket, and any betting or points scoring.
