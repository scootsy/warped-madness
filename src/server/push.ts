// Push notifications (Web Push). Works on iPhone once the app is added to the Home Screen
// (iOS 16.4+), and in desktop and Android browsers. No outside account is needed: the
// server makes its own signing keys (VAPID) on first start and keeps them in the database.
import webpush from 'web-push';
import { config } from './config';
import { getSetting, now, setSetting, type DB } from './db';
import { bad } from './util';

export interface Notice {
  userIds: string[];
  title: string;
  body: string;
  url: string; // path inside the app, e.g. /b/<id>
  tag: string; // a newer notification with the same tag replaces the older one
}

export interface SubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

type Sender = (sub: webpush.PushSubscription, payload: string, options: webpush.RequestOptions) => Promise<{ statusCode: number }>;

// Only real push services: the server makes requests to these addresses, so random ones
// (like something on your home network) are refused.
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

const TTL_SECONDS = 4 * 24 * 3600; // a phone that's off for a few days still gets it

export class Push {
  private keys: { publicKey: string; privateKey: string };

  constructor(
    private db: DB,
    private sender: Sender = (sub, payload, options) => webpush.sendNotification(sub, payload, options),
    private allowAnyHost = false,
  ) {
    this.keys = this.loadKeys();
  }

  private loadKeys() {
    const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
    const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
    if (envPublic && envPrivate) return { publicKey: envPublic, privateKey: envPrivate };
    const stored = getSetting(this.db, 'vapid');
    if (stored) return JSON.parse(stored) as { publicKey: string; privateKey: string };
    const made = webpush.generateVAPIDKeys();
    setSetting(this.db, 'vapid', JSON.stringify(made));
    return made;
  }

  get publicKey() {
    return this.keys.publicKey;
  }

  private subject() {
    // Push services want a way to contact whoever runs the server: an https address works.
    const s = process.env.VAPID_SUBJECT?.trim() || config.publicUrl || 'https://github.com/scootsy/warped-madness';
    return /^(https:|mailto:)/.test(s) ? s : `https://${s.replace(/^http:\/\//, '')}`;
  }

  subscribe(userId: string, sub: SubscriptionInput, device: string | null) {
    let url: URL;
    try {
      url = new URL(sub.endpoint);
    } catch {
      throw bad('That isn’t a push address.');
    }
    if (url.protocol !== 'https:' && !this.allowAnyHost) throw bad('That isn’t a push address.');
    if (!this.allowAnyHost && !PUSH_HOSTS.some((h) => h.test(url.hostname))) throw bad('That push service isn’t supported.');
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, device, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`,
      )
      .run(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, device?.slice(0, 120) ?? null, now());
  }

  unsubscribe(userId: string, endpoint: string) {
    this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, userId);
  }

  /** How many devices a person gets notifications on. */
  devices(userId: string): number {
    return (this.db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(userId) as { n: number }).n;
  }

  /** Send to every device of every listed person. Returns how many devices accepted it. */
  async send(n: Notice): Promise<number> {
    if (config.offline && !this.allowAnyHost) return 0;
    const ids = [...new Set(n.userIds)].filter(Boolean);
    if (!ids.length) return 0;
    const rows = this.db
      .prepare(`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (${ids.map(() => '?').join(',')})`)
      .all(...ids) as { endpoint: string; p256dh: string; auth: string }[];
    const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag });
    const options: webpush.RequestOptions = {
      TTL: TTL_SECONDS,
      urgency: 'normal',
      vapidDetails: { subject: this.subject(), publicKey: this.keys.publicKey, privateKey: this.keys.privateKey },
      timeout: 10000,
      ...(process.env.HTTPS_PROXY ? { proxy: process.env.HTTPS_PROXY } : {}),
    };
    let ok = 0;
    await Promise.all(
      rows.map(async (r) => {
        try {
          await this.sender({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload, options);
          this.db.prepare('UPDATE push_subscriptions SET last_ok_at = ? WHERE endpoint = ?').run(now(), r.endpoint);
          ok++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          // Gone, or made with old keys: the phone will sign up again next time the app opens.
          if (status === 404 || status === 410 || status === 403) {
            this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(r.endpoint);
            console.info(`Push: removed a device the push service no longer accepts (${status}).`);
          }
          else console.warn(`Push failed (${status ?? 'network'}): ${(e as Error).message}`);
        }
      }),
    );
    return ok;
  }
}
