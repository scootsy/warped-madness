// Two-player walk-through on emulated iPhones against a running server, with screenshots.
// Usage: BASE=http://localhost:8080 ADMIN_CODE=letmein OUT=./shots npx tsx tests/e2e/two-player.cjs
// Uses the live Apple Music API, so keep runs occasional (Apple allows ~20 calls a minute).
const { chromium, devices } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
// Run with tsx so the shared bracket engine (TypeScript) can be required directly.
const { computeGames, picksMap } = require('../../src/shared/bracket.ts');

const BASE = process.env.BASE || 'http://localhost:8080';
const OUT = process.env.OUT || path.join(process.cwd(), 'shots');
const CODE = process.env.ADMIN_CODE || 'letmein';
const SIZE = Number(process.env.SIZE || 16);
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.log('•', ...a);
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;

async function api(ctx, method, url, body) {
  const res = await ctx.request.fetch(BASE + url, { method, headers: method === 'GET' ? { 'x-wm': '1' } : { 'x-wm': '1', 'content-type': 'application/json' }, data: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}

let onFail = async () => {};
(async () => {
  const browser = await chromium.launch({ proxy });
  const phone = devices['iPhone 14'];
  const scottCtx = await browser.newContext({ ...phone });
  const mikeCtx = await browser.newContext({ ...phone });
  const scott = await scottCtx.newPage();
  const mike = await mikeCtx.newPage();
  const shot = async (page, name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    log('shot', name);
  };
  onFail = async () => {
    await scott.screenshot({ path: path.join(OUT, 'FAIL-scott.png') }).catch(() => {});
    await mike.screenshot({ path: path.join(OUT, 'FAIL-mike.png') }).catch(() => {});
    console.log('scott at', scott.url(), '\nmike at', mike.url());
    if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
  };
  const errors = [];
  for (const p of [scott, mike]) p.on('pageerror', (e) => errors.push(e.stack || e.message));

  // 1. First-run setup.
  await scott.goto(BASE + '/');
  await scott.waitForURL('**/setup');
  await shot(scott, '01-first-run');
  await scott.fill('#name', 'Scott');
  await scott.fill('#pin', '1234');
  await scott.fill('#code', CODE);
  await scott.click('text=Create owner account');
  await scott.waitForURL('**/new');

  // 2. New bracket.
  await scott.click(`button:has-text("${SIZE === 64 ? '64 songs' : SIZE}")`);
  await scott.fill('#n2', 'Mike');
  await shot(scott, '02-new-bracket');
  await scott.click('text=Create & get invite link');
  await scott.waitForURL('**/b/**');
  const id = scott.url().split('/b/')[1].split('/')[0];
  log('bracket', id);
  await shot(scott, '03-lobby');

  // 3. Brother joins from the invite.
  const state = await api(scottCtx, 'GET', `/api/brackets/${id}`);
  await mike.goto(BASE + state.links.invite);
  await mike.waitForSelector('text=Join the bracket');
  await mike.fill('#pin', '9876');
  await shot(mike, '04-join');
  await mike.click('button:has-text("Join the bracket")');
  await mike.waitForURL('**/b/**');

  // 4. Coin flip, seen live on both phones.
  await scott.getByRole('button', { name: 'Flip the coin' }).click();
  await mike.waitForSelector('text=builds the left half', { timeout: 10000 });
  await scott.waitForTimeout(2300);
  await shot(mike, '05-coin-mike');
  await scott.getByRole('button', { name: 'Start the draft' }).click();
  await scott.waitForSelector('text=Search Apple Music');

  // 5. Draft: one real search in the UI…
  await scott.click('button:has-text("Search Apple Music")');
  await scott.fill('input[aria-label="Search Apple Music"]', 'until the day i die story of the year');
  await scott.waitForSelector('button[aria-label^="Add Until the Day I Die"]', { timeout: 20000 });
  await shot(scott, '06-search');
  await scott.click('button[aria-label^="Add Until the Day I Die"] >> nth=0');
  await scott.waitForTimeout(800);
  await scott.fill('input[aria-label="Search Apple Music"]', 'dead my chemical romance');
  await scott.waitForSelector('text=Explicit version', { timeout: 20000 });
  await shot(scott, '07-search-explicit');
  await scott.click('button[aria-label="Close"]');

  // …then fill the rest through the API with a handful of artist searches.
  const fill = async (ctx, slot, artists) => {
    const s = await api(ctx, 'GET', `/api/brackets/${id}`);
    const me = s.players.find((p) => p.slot === slot);
    const regions = me.half === 'left' ? [0, 1] : [2, 3];
    const per = SIZE / 4;
    let have = s.entries.filter((e) => e.ownerSlot === slot).length;
    for (const a of artists) {
      if (have >= per * 2) break;
      const { results } = await api(ctx, 'GET', `/api/music/search?q=${encodeURIComponent(a)}`);
      let added = 0;
      for (const r of results) {
        if (added >= 2 || have >= per * 2) break;
        if (r.tags.length) continue;
        const counts = (await api(ctx, 'GET', `/api/brackets/${id}`)).regions;
        const region = counts[regions[0]].filled < per ? regions[0] : regions[1];
        try {
          await api(ctx, 'POST', `/api/brackets/${id}/entries`, { appleId: r.appleId, region });
          added++;
          have++;
        } catch (e) {
          /* duplicate or cap: skip */
        }
      }
    }
    return have;
  };
  const sCount = await fill(scottCtx, 'A', ['taking back sunday', 'my chemical romance', 'fall out boy', 'brand new', 'jimmy eat world', 'paramore', 'the used', 'yellowcard', 'saosin']);
  const mCount = await fill(mikeCtx, 'B', ['simple plan', 'silverstein', 'senses fail', 'underoath', 'hawthorne heights', 'thrice', 'mayday parade', 'all time low', 'motion city soundtrack']);
  log('drafted', sCount, mCount);
  await scott.waitForTimeout(6000); // let Deezer numbers arrive
  await scott.reload();
  await scott.waitForSelector('text=Seeding');
  await shot(scott, '08-draft');
  await scott.click('button:has-text("Auto-seed")');
  await scott.waitForTimeout(1200);
  await scott.evaluate(() => window.scrollTo(0, 600));
  await shot(scott, '09-auto-seeded');

  // 6. Lock both; reveal.
  await api(mikeCtx, 'POST', `/api/brackets/${id}/auto-seed`, { keepManual: true });
  await api(mikeCtx, 'POST', `/api/brackets/${id}/lock`);
  scott.on('dialog', (d) => d.accept());
  mike.on('dialog', (d) => d.accept());
  await scott.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await scott.click('button:has-text("Lock my half")');
  await scott.waitForSelector('text=Region 1 of 4', { timeout: 10000 });
  await scott.waitForTimeout(2500);
  await shot(scott, '10-reveal');
  await scott.click('text=Skip');
  const st2 = await api(scottCtx, 'GET', `/api/brackets/${id}`);
  for (const d of st2.duplicates) log('duplicate', d.title, d.status);
  await scott.getByRole('button', { name: /Start the picks/ }).click();

  // 7. Picks: one in the UI, the rest through the API.
  await scott.waitForSelector('text=Picking Mike', { timeout: 10000 });
  await shot(scott, '11-matchup');
  await scott.click('button[aria-label^="Advance"] >> nth=1');
  await scott.waitForTimeout(900);
  await shot(scott, '12-picked');
  const pickAll = async (ctx, slot, underdogEvery) => {
    for (let round = 1; round <= Math.log2(SIZE) - 1; round++) {
      const s = await api(ctx, 'GET', `/api/brackets/${id}`);
      const me = s.players.find((p) => p.slot === slot);
      const half = me.half === 'left' ? 'right' : 'left';
      const byId = new Map(s.entries.map((e) => [e.id, e]));
      const all = computeGames(SIZE, s.entries, picksMap(s.picks));
      let i = 0;
      for (const g of all[round - 1]) {
        if (g.half !== half || g.winner) continue;
        const a = byId.get(g.a);
        const b = byId.get(g.b);
        const upset = i++ % underdogEvery === 0;
        const w = upset ? (a.seed > b.seed ? a : b) : a.seed < b.seed ? a : b;
        await api(ctx, 'POST', `/api/brackets/${id}/picks`, { round, slot: g.slot, winnerId: w.id, hotTake: round === 2 && i === 1 ? 'Not even close. The bridge alone wins this.' : undefined });
      }
    }
  };
  await pickAll(scottCtx, 'A', 3);
  await pickAll(mikeCtx, 'B', 4);
  await mike.reload();
  await mike.getByRole('button', { name: 'Bracket', exact: true }).click();
  await mike.waitForTimeout(800);
  await shot(mike, '13-region-view');
  await mike.click('button:has-text("Full bracket")');
  await mike.waitForTimeout(800);
  await shot(mike, '14-full-bracket');
  await api(scottCtx, 'POST', `/api/brackets/${id}/finalize`);
  await api(mikeCtx, 'POST', `/api/brackets/${id}/finalize`);

  // 8. Debate Room and champion.
  await scott.reload();
  await scott.waitForSelector('text=The Debate Room', { timeout: 10000 });
  await api(mikeCtx, 'POST', `/api/brackets/${id}/posts`, { body: 'Mine has the better chorus and you know it.' });
  await api(scottCtx, 'POST', `/api/brackets/${id}/posts`, { body: 'Bold words from someone whose song needed an upset to get here.' });
  await scott.waitForTimeout(1500);
  await shot(scott, '15-debate');
  await mike.getByRole('button', { name: 'Play', exact: true }).click();
  await mike.waitForSelector('text=I concede', { timeout: 10000 });
  await mike.getByRole('button', { name: /I concede/ }).click();
  await scott.waitForSelector('text=Champion of', { timeout: 10000 });
  await scott.waitForTimeout(2500);
  await shot(scott, '16-champion');
  await scott.evaluate(() => window.scrollTo(0, 700));
  await shot(scott, '17-stats');

  // 9. Big screen.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await scottCtx.storageState() });
  const d = await desk.newPage();
  await d.goto(`${BASE}/b/${id}`);
  await d.waitForTimeout(2500);
  await shot(d, '18-desktop');
  await d.goto(`${BASE}/b/${id}/tv`);
  await d.waitForTimeout(2500);
  await shot(d, '19-tv');

  // 10. Image export renders.
  const download = d.waitForEvent('download', { timeout: 20000 }).catch(() => null);
  await d.goto(`${BASE}/b/${id}`);
  await d.getByRole('button', { name: /Bracket image/ }).click();
  const dl = await download;
  if (dl) {
    await dl.saveAs(path.join(OUT, '20-export.png'));
    log('export saved');
  } else log('export: no download event (share sheet?)');

  if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
  await browser.close();
  console.log(errors.length ? 'Done with page errors' : 'Done, no page errors');
})().catch(async (e) => {
  console.error(e);
  await onFail();
  process.exit(1);
});
