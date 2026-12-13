// Album art proxy: saves Apple artwork in the data folder so finished brackets keep their art,
// and serves it from our own address so the app can read colors and draw the export image.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { sha256 } from './util';

const ALLOWED_SIZES = [100, 200, 300, 600];
const dir = () => path.join(config.dataDir, 'art');

export function artUrlFor(template: string, size: number) {
  return template.replace('{w}', String(size)).replace('{h}', String(size));
}

export function isAllowedArt(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)mzstatic\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

const inflight = new Map<string, Promise<Buffer | null>>();

export async function getArt(template: string, sizeIn: number): Promise<{ file: string } | { redirect: string }> {
  const size = ALLOWED_SIZES.reduce((best, s) => (Math.abs(s - sizeIn) < Math.abs(best - sizeIn) ? s : best), 300);
  const url = artUrlFor(template, size);
  const file = path.join(dir(), `${sha256(url)}.jpg`);
  if (fs.existsSync(file)) return { file };
  if (config.offline) return { redirect: url };
  let p = inflight.get(file);
  if (!p) {
    p = (async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 10000);
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(t);
        if (!res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        fs.mkdirSync(dir(), { recursive: true });
        fs.writeFileSync(file, buf);
        return buf;
      } catch {
        return null;
      } finally {
        inflight.delete(file);
      }
    })();
    inflight.set(file, p);
  }
  const buf = await p;
  return buf ? { file } : { redirect: url };
}
