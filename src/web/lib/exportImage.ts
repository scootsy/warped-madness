// Draws the finished bracket to a PNG for the group chat. Art comes through our own proxy,
// so the canvas stays readable.
import { artSrc } from './api';
import { BOX_H, BOX_W, LINE_H, layoutBracket } from './layout';
import type { View } from './view';

const COLORS = { bg: '#0b0b0f', surface: '#16161e', surface3: '#282836', line: '#3a3a4c', text: '#f4f1ea', muted: '#a3a0b0', a: '#ff3d7f', b: '#3dd6ff', gold: '#ffc93d', acid: '#e6ff3d' };

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

export async function renderBracketImage(v: View): Promise<Blob> {
  await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 14px "Inter Variable"')]).catch(() => {});
  const layout = layoutBracket(v.s.size, v.s.regions.map((r) => r.name));
  const HEADER = 230;
  const FOOTER = 50;
  const W = layout.width;
  const H = layout.height + HEADER + FOOTER;
  const scale = v.s.size === 64 ? 1.5 : 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // Load every artwork first.
  const arts = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    v.s.entries.map(async (e) => {
      const src = artSrc(e.song.artworkUrl, 100);
      arts.set(e.id, src ? await loadImage(src) : null);
    }),
  );
  const champ = v.s.champion ? v.byId.get(v.s.champion.entryId) : undefined;
  const champArt = champ ? await loadImage(artSrc(champ.song.artworkUrl, 300) ?? '') : null;

  // Header.
  const a = v.player('A');
  const b = v.player('B');
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.acid;
  ctx.font = '700 13px "Inter Variable", Inter, sans-serif';
  ctx.fillText((v.s.topic || 'Warped Madness').toUpperCase(), 28, 44);
  ctx.fillStyle = COLORS.text;
  ctx.font = '64px Anton, Impact, sans-serif';
  ctx.fillText(v.s.title.toUpperCase(), 26, 108);
  ctx.font = '22px Anton, Impact, sans-serif';
  ctx.fillStyle = COLORS.a;
  const aName = (a?.name ?? 'A').toUpperCase();
  ctx.fillText(aName, 28, 142);
  const aw = ctx.measureText(aName).width;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText(' VS ', 28 + aw, 142);
  const vw = ctx.measureText(' VS ').width;
  ctx.fillStyle = COLORS.b;
  ctx.fillText((b?.name ?? 'B').toUpperCase(), 28 + aw + vw, 142);

  if (champ) {
    const size = 150;
    const x = W - size - 340;
    const y = 36;
    if (champArt) {
      ctx.save();
      roundRect(ctx, x, y, size, size, 14);
      ctx.clip();
      ctx.drawImage(champArt, x, y, size, size);
      ctx.restore();
    }
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 3;
    roundRect(ctx, x, y, size, size, 14);
    ctx.stroke();
    ctx.fillStyle = COLORS.gold;
    ctx.font = '26px Anton, Impact, sans-serif';
    ctx.fillText('CHAMPION', x + size + 20, y + 34);
    ctx.fillStyle = COLORS.text;
    ctx.font = '34px Anton, Impact, sans-serif';
    ctx.fillText(fitText(ctx, champ.song.title.toUpperCase(), 300), x + size + 20, y + 80);
    ctx.font = '500 16px "Inter Variable", Inter, sans-serif';
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(fitText(ctx, `${champ.song.artist} · ${v.player(champ.ownerSlot)?.name}’s song`, 300), x + size + 20, y + 108);
  }

  ctx.translate(0, HEADER);
  // Connectors.
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1.5;
  for (const d of layout.connectors) ctx.stroke(new Path2D(d));
  // Region labels.
  for (const l of layout.labels) {
    ctx.font = '15px Anton, Impact, sans-serif';
    const owner = l.region !== undefined ? v.s.regions[l.region].ownerSlot : null;
    ctx.fillStyle = l.region === undefined ? COLORS.gold : owner === 'A' ? COLORS.a : owner === 'B' ? COLORS.b : COLORS.muted;
    ctx.textAlign = l.align;
    ctx.fillText(l.text.toUpperCase(), l.x, l.y);
  }
  ctx.textAlign = 'left';
  // Games.
  const byKey = new Map(v.games.flat().map((g) => [g.key, g]));
  for (const box of layout.boxes) {
    const g = byKey.get(`${box.round}-${box.slot}`)!;
    [g.a, g.b].forEach((id, i) => {
      const y = box.y + i * (LINE_H + 2);
      const e = id ? v.byId.get(id) : undefined;
      const won = !!g.winner && g.winner === id;
      const lost = !!g.winner && g.winner !== id;
      ctx.globalAlpha = lost ? 0.42 : 1;
      ctx.fillStyle = won ? COLORS.surface3 : COLORS.surface;
      roundRect(ctx, box.x, y, BOX_W, LINE_H, 5);
      ctx.fill();
      if (box.side === 'center' && won) {
        ctx.strokeStyle = COLORS.gold;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (e) {
        ctx.fillStyle = e.ownerSlot === 'A' ? COLORS.a : COLORS.b;
        ctx.fillRect(box.x, y + 4, 2, LINE_H - 8);
        ctx.fillStyle = COLORS.muted;
        ctx.font = '12px Anton, Impact, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(e.seed), box.x + 12, y + 17);
        ctx.textAlign = 'left';
        const img = arts.get(e.id);
        if (img) ctx.drawImage(img, box.x + 22, y + 3, 20, 20);
        ctx.fillStyle = COLORS.text;
        ctx.font = `${won ? 700 : 500} 11.5px "Inter Variable", Inter, sans-serif`;
        ctx.fillText(fitText(ctx, e.song.title, BOX_W - 54), box.x + 47, y + 17);
      }
      ctx.globalAlpha = 1;
    });
    void BOX_H;
  }
  ctx.translate(0, -HEADER);
  ctx.fillStyle = COLORS.muted;
  ctx.font = '500 13px "Inter Variable", Inter, sans-serif';
  ctx.fillText(`Warped Madness · ${new Date().toLocaleDateString()}`, 28, H - 20);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the image'))), 'image/png'));
}

export async function shareBracketImage(v: View): Promise<'shared' | 'downloaded'> {
  const blob = await renderBracketImage(v);
  const name = `${v.s.title.replace(/[^\w\- ]+/g, '').trim() || 'bracket'}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: v.s.title });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
