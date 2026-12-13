// Pull a vivid accent color out of album art (served from our own origin, so canvas can read it).
import { useEffect, useState } from 'react';

const cache = new Map<string, string>();

function pick(data: Uint8ClampedArray): string {
  let best = { score: -1, r: 255, g: 61, b: 127 };
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const light = (max + min) / 510;
    const score = sat * (1 - Math.abs(light - 0.55) * 1.4);
    if (score > best.score) best = { score, r, g, b };
  }
  // Lift dark picks so they read on a black background.
  let { r, g, b } = best;
  const max = Math.max(r, g, b);
  if (best.score < 0.12) return '#f4f1ea';
  if (max < 170) {
    const k = 170 / Math.max(1, max);
    r = Math.min(255, r * k);
    g = Math.min(255, g * k);
    b = Math.min(255, b * k);
  }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export function artColor(src: string): Promise<string> {
  const hit = cache.get(src);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, 12, 12);
        const color = pick(ctx.getImageData(0, 0, 12, 12).data);
        cache.set(src, color);
        resolve(color);
      } catch {
        resolve('#f4f1ea');
      }
    };
    img.onerror = () => resolve('#f4f1ea');
    img.src = src;
  });
}

export function useArtColor(src: string | null): string | null {
  const [color, setColor] = useState<string | null>(src ? cache.get(src) ?? null : null);
  useEffect(() => {
    let alive = true;
    if (!src) return;
    void artColor(src).then((c) => alive && setColor(c));
    return () => {
      alive = false;
    };
  }, [src]);
  return color;
}
