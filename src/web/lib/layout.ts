// Geometry for the classic two-sided bracket: left half flows right, right half flows left,
// the Championship sits in the middle. Used by the zoomable view, TV mode and the image export.
import { finalRound, gamesInRound, halfFinalRound, regionRounds } from '../../shared/bracket';

export const BOX_W = 176;
export const LINE_H = 26;
export const LINE_GAP = 2;
export const BOX_H = LINE_H * 2 + LINE_GAP;
const COL_GAP = 30;
const PITCH = BOX_H + 12;
const TOP = 44;
const SIDE = 20;
const REGION_GAP = 34; // room for the second region's label

export interface GameBox {
  round: number;
  slot: number;
  x: number;
  y: number;
  side: 'left' | 'right' | 'center';
}

export interface BracketLayout {
  width: number;
  height: number;
  boxes: GameBox[];
  connectors: string[]; // SVG path data
  labels: { x: number; y: number; text: string; align: 'left' | 'right' | 'center'; region?: number }[];
}

export function layoutBracket(size: number, regionNames: string[] = []): BracketLayout {
  const rr = regionRounds(size);
  const hf = halfFinalRound(size);
  const fin = finalRound(size);
  const cols = 2 * hf + 1;
  const colX = (c: number) => SIDE + c * (BOX_W + COL_GAP);
  const width = colX(cols - 1) + BOX_W + SIDE;
  const perHalfR1 = gamesInRound(size, 1) / 2;
  const height = TOP + perHalfR1 * PITCH + REGION_GAP + 20;
  const centers = new Map<string, number>(); // `${round}-${slot}` -> center y
  const boxes: GameBox[] = [];

  for (let r = 1; r <= hf; r++) {
    const count = gamesInRound(size, r);
    for (let s = 0; s < count; s++) {
      const left = r <= rr ? s < count / 2 : s === 0;
      const j = left ? s : r <= rr ? s - count / 2 : 0;
      let cy: number;
      if (r === 1) cy = TOP + j * PITCH + (j >= perHalfR1 / 2 ? REGION_GAP : 0) + BOX_H / 2;
      else cy = ((centers.get(`${r - 1}-${2 * s}`) ?? 0) + (centers.get(`${r - 1}-${2 * s + 1}`) ?? 0)) / 2;
      centers.set(`${r}-${s}`, cy);
      const col = left ? r - 1 : cols - r;
      boxes.push({ round: r, slot: s, x: colX(col), y: cy - BOX_H / 2, side: left ? 'left' : 'right' });
    }
  }
  const fcy = ((centers.get(`${hf}-0`) ?? 0) + (centers.get(`${hf}-1`) ?? 0)) / 2;
  centers.set(`${fin}-0`, fcy);
  boxes.push({ round: fin, slot: 0, x: colX(hf), y: fcy - BOX_H / 2, side: 'center' });

  // Elbow connectors from each game to the game it feeds.
  const byKey = new Map(boxes.map((b) => [`${b.round}-${b.slot}`, b]));
  const connectors: string[] = [];
  for (const b of boxes) {
    if (b.round === fin) continue;
    const next = byKey.get(`${b.round + 1}-${Math.floor(b.slot / 2)}`);
    if (!next) continue;
    const y1 = b.y + BOX_H / 2;
    const y2 = next.y + BOX_H / 2;
    if (b.side === 'left') {
      const x1 = b.x + BOX_W;
      const x2 = next.x;
      const mx = x1 + (x2 - x1) / 2;
      connectors.push(`M${x1} ${y1}H${mx}V${y2}H${x2}`);
    } else {
      const x1 = b.x;
      const x2 = next.x + BOX_W;
      const mx = x2 + (x1 - x2) / 2;
      connectors.push(`M${x1} ${y1}H${mx}V${y2}H${x2}`);
    }
  }

  // Region labels above each region's first-round block.
  const labels: BracketLayout['labels'] = [];
  const perRegionR1 = gamesInRound(size, 1) / 4;
  for (let region = 0; region < 4; region++) {
    const left = region < 2;
    const first = byKey.get(`1-${region * perRegionR1}`)!;
    labels.push({ x: left ? first.x : first.x + BOX_W, y: first.y - 10, text: regionNames[region] ?? `Region ${region + 1}`, align: left ? 'left' : 'right', region });
  }
  const finalBox = byKey.get(`${fin}-0`)!;
  labels.push({ x: finalBox.x + BOX_W / 2, y: finalBox.y - 16, text: 'Championship', align: 'center' });
  return { width, height, boxes, connectors, labels };
}
