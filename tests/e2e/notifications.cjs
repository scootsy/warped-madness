// Notifications and nudges in a real browser, against a running server with a fresh database.
// Usage: BASE=http://localhost:8080 ADMIN_CODE=letmein OUT=./shots npx tsx tests/e2e/notifications.cjs
// The browser's push service is stubbed (subscribing needs Google's servers); a notification is
// delivered straight to the service worker through DevTools instead.
const { chromium, devices } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:8080';
const OUT = process.env.OUT || path.join(process.cwd(), 'shots');
const CODE = process.env.ADMIN_CODE || 'letmein';
require('fs').mkdirSync(OUT, { recursive: true });

async function api(ctx, method, url, body) {
  const res = await ctx.request.fetch(BASE + url, { method, headers: method === 'GET' ? { 'x-wm': '1' } : { 'x-wm': '1', 'content-type': 'application/json' }, data: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const j = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} ${res.status()} ${JSON.stringify(j)}`);
  return j;
}

(async () => {
  const browser = await chromium.launch({channel:'chromium'});
  const errors = [];
  // Scott on a desktop browser (push works there without a Home Screen install).
  const sctx = await browser.newContext({ viewport: { width: 430, height: 900 }, deviceScaleFactor: 2 });
  await sctx.grantPermissions(['notifications'], { origin: BASE });
  // Stand-in for the browser's push service (the real one isn't reachable from this sandbox).
  await sctx.addInitScript(() => {
    const fake = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-device',
      options: { applicationServerKey: null },
      toJSON() {
        return { endpoint: this.endpoint, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
      },
      async unsubscribe() {
        localStorage.removeItem('__sub');
        return true;
      },
    };
    if (window.PushManager) {
      PushManager.prototype.subscribe = async function () {
        localStorage.setItem('__sub', '1');
        return fake;
      };
      PushManager.prototype.getSubscription = async function () {
        return localStorage.getItem('__sub') ? fake : null;
      };
    }
  });
  const scott = await sctx.newPage();
  scott.on('pageerror', (e) => errors.push(e.stack));
  await api(sctx, 'POST', '/api/setup', { name: 'Scott', pin: '1234', adminCode: CODE });
  const { id } = await api(sctx, 'POST', '/api/brackets', { title: 'Warped Madness', topic: 'Pop punk', size: 16, names: ['Scott', 'Mike'], rules: {} });
  const st = await api(sctx, 'GET', `/api/brackets/${id}`);

  const phone = devices['iPhone 14'];
  const mctx = await browser.newContext({ ...phone });
  const mike = await mctx.newPage();
  mike.on('pageerror', (e) => errors.push(e.stack));
  await api(mctx, 'POST', `/api/join/${st.links.invite.split('/').pop()}`, { name: 'Mike', pin: '9876' });

  await scott.goto(`${BASE}/b/${id}`);
  await scott.waitForSelector('text=Know when it’s your turn');
  await scott.screenshot({ path: path.join(OUT, '1-prompt-desktop.png') });
  await scott.getByRole('button', { name: 'Turn on notifications' }).click();
  await scott.waitForSelector('text=Notifications on', { timeout: 10000 });
  const devs = await api(sctx, 'GET', '/api/push/key');
  console.log('server devices for Scott:', devs.devices);

  // Mike's iPhone (Safari, not installed): instructions instead of a button.
  await mike.goto(`${BASE}/b/${id}`);
  await mike.waitForSelector('text=Know when it’s your turn');
  await mike.screenshot({ path: path.join(OUT, '2-prompt-iphone.png') });

  // Mike flips the coin; now Scott's the one being waited on? (setup waits on creator A) -> Mike nudges Scott.
  await api(mctx, 'POST', `/api/brackets/${id}/coin`);
  await api(mctx, 'POST', `/api/brackets/${id}/start-draft`);
  await mike.reload();
  await mike.getByRole('button', { name: /Nudge Scott/ }).click();
  await mike.waitForSelector('text=Send Scott a notification');
  await mike.screenshot({ path: path.join(OUT, '3-nudge-sheet.png') });
  await mike.getByRole('button', { name: /Send Scott a notification/ }).click();
  await mike.waitForTimeout(1500);
  await mike.screenshot({ path: path.join(OUT, '4-nudge-result.png') });

  // Scott's Me page.
  await scott.goto(`${BASE}/me`);
  await scott.waitForSelector('text=On for this device');
  await scott.screenshot({ path: path.join(OUT, '5-me-on.png'), fullPage: true });

  // Scott: start the draft, then Scott nudges Mike (no notifications) -> text option only.
  await scott.goto(`${BASE}/b/${id}`);
  await scott.getByRole('button', { name: /Nudge Mike/ }).click();
  await scott.waitForSelector('text=hasn’t turned on notifications');
  await scott.screenshot({ path: path.join(OUT, '6-nudge-text-only.png') });

  // The service worker shows a pushed notification (delivered straight to it via DevTools).
  const cdp = await sctx.newCDPSession(scott);
  await cdp.send('ServiceWorker.enable');
  const regId = await new Promise((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((x) => x.scopeURL.startsWith(BASE));
      if (r) resolve(r.registrationId);
    });
  });
  await scott.evaluate(() => navigator.serviceWorker.ready);
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: regId, data: JSON.stringify({ title: 'Mike locked their half', body: 'Your turn: 3 of 8 songs.', url: `/b/${id}`, tag: `${id}:draft` }) });
  await scott.waitForTimeout(1500);
  const shown = await scott.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data })));
  console.log('notifications shown:', JSON.stringify(shown));

  // Turning off removes this device on the server.
  await scott.goto(`${BASE}/me`);
  await scott.getByRole('button', { name: 'Turn off' }).click();
  await scott.waitForSelector('text=Turn on notifications');
  console.log('server devices after turning off:', (await api(sctx, 'GET', '/api/push/key')).devices);

  console.log(errors.length ? 'PAGE ERRORS\n' + errors.join('\n') : 'no page errors');
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
