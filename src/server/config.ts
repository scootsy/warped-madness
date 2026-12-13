import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8080),
  host: env.HOST ?? '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR ?? './data'),
  adminCode: env.ADMIN_CODE?.trim() || null,
  publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, '') || null,
  lastfmKey: env.LASTFM_API_KEY?.trim() || null,
  youtubeKey: env.YOUTUBE_API_KEY?.trim() || null,
  storefront: (env.APPLE_STOREFRONT ?? 'us').toLowerCase(),
  // Calls per minute allowed to Apple's iTunes API (Apple documents roughly 20).
  appleRatePerMinute: Number(env.APPLE_RATE_PER_MINUTE ?? 20),
  // YouTube search calls allowed per day (the default Google quota is 100).
  youtubeSearchesPerDay: Number(env.YOUTUBE_SEARCHES_PER_DAY ?? 90),
  // Skip network calls (tests).
  offline: env.WM_OFFLINE === '1',
  webDir: path.resolve(env.WEB_DIR ?? './dist/web'),
};
