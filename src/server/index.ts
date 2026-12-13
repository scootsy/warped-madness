import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { openDb } from './db';
import { createApp } from './app';
import { adminCode, needsSetup } from './auth';

const db = openDb(config.dataDir);
const app = createApp(db);

// Nightly copy of the database into the data folder (keeps the last 7).
function backup() {
  try {
    const dir = path.join(config.dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `warped-madness-${new Date().toISOString().slice(0, 10)}.sqlite`);
    if (!fs.existsSync(file)) {
      void db.backup(file).then(() => {
        const old = fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite')).sort().slice(0, -7);
        for (const f of old) fs.rmSync(path.join(dir, f));
      });
    }
  } catch (e) {
    app.log.warn({ err: e }, 'backup failed');
  }
}

async function main() {
  await app.listen({ port: config.port, host: config.host });
  if (needsSetup(db)) {
    const code = adminCode(db);
    app.log.info('──────────────────────────────────────────────');
    app.log.info(`Warped Madness is ready for first-time setup.`);
    app.log.info(`Open the app and enter this setup code: ${code}`);
    app.log.info('──────────────────────────────────────────────');
  }
  if (!config.lastfmKey && !config.youtubeKey) app.log.info('Popularity: using Deezer only (add LASTFM_API_KEY or YOUTUBE_API_KEY for more sources).');
  backup();
  setInterval(backup, 6 * 3600_000).unref();
}

const shutdown = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
