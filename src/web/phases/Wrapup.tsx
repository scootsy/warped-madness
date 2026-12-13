import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import confetti from 'canvas-confetti';
import { Crown, ImageDown, Repeat, Archive, Plus, FileDown } from 'lucide-react';
import { AppleLink, Art, PreviewButton } from '../components/ui';
import { Thread } from './Debate';
import { api, reducedMotion } from '../lib/api';
import { useAction, useToast } from '../lib/toast';
import { shareBracketImage } from '../lib/exportImage';
import { slotColor, type View } from '../lib/view';
import { computeStats } from '../../shared/stats';

export function ChampionHero({ v, celebrate = true }: { v: View; celebrate?: boolean }) {
  const s = v.s;
  const champ = s.champion ? v.byId.get(s.champion.entryId) : undefined;
  useEffect(() => {
    if (!champ || !celebrate || reducedMotion()) return;
    const key = `confetti:${s.id}:${s.champion?.at}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    const colors = ['#ff3d7f', '#3dd6ff', '#e6ff3d', '#ffc93d', '#f4f1ea'];
    void confetti({ particleCount: 140, spread: 90, origin: { y: 0.3 }, colors, disableForReducedMotion: true });
    setTimeout(() => void confetti({ particleCount: 80, angle: 60, spread: 70, origin: { x: 0, y: 0.5 }, colors, disableForReducedMotion: true }), 400);
    setTimeout(() => void confetti({ particleCount: 80, angle: 120, spread: 70, origin: { x: 1, y: 0.5 }, colors, disableForReducedMotion: true }), 650);
  }, [champ, celebrate, s.id, s.champion?.at]);
  if (!champ) return null;
  return (
    <div className="center stack" style={{ alignItems: 'center', paddingTop: 8 }}>
      <motion.div initial={{ scale: 0.6, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', damping: 12, stiffness: 140 }} style={{ position: 'relative' }}>
        <Art song={champ.song} size={240} radius={18} />
        <div style={{ position: 'absolute', inset: -4, borderRadius: 22, border: '4px solid var(--gold)', boxShadow: '0 0 60px rgba(255,201,61,.35)' }} />
        <Crown size={44} color="var(--gold)" fill="var(--gold)" style={{ position: 'absolute', top: -30, left: '50%', marginLeft: -22, transform: 'rotate(-8deg)' }} />
      </motion.div>
      <div className="kicker" style={{ color: 'var(--gold)', marginTop: 12 }}>
        Champion of {s.title}
      </div>
      <h1 className="display" style={{ fontSize: 44 }}>
        {champ.song.title}
      </h1>
      <div className="muted">
        {champ.song.artist} · <span style={{ color: slotColor(champ.ownerSlot) }}>{v.player(champ.ownerSlot)?.name}’s song</span>
      </div>
      {s.champion?.note && <div className="small faint">{s.champion.note}</div>}
      <div className="row" style={{ justifyContent: 'center' }}>
        <PreviewButton song={champ.song} />
        <AppleLink song={champ.song} />
      </div>
    </div>
  );
}

export function StatsPanel({ v }: { v: View }) {
  const st = useMemo(() => computeStats(v.s), [v.s]);
  return (
    <div className="stack">
      <h2 className="display">The numbers</h2>
      <div className="grid-2">
        {st.pickers.map((p) => (
          <div className="stat" key={p.slot} style={{ borderColor: slotColor(p.slot) }}>
            <div className="kicker">{p.name}’s picks</div>
            <div className="v">{p.upsets} upsets</div>
            <div className="small muted">{p.chalkPct === null ? '—' : p.chalkPct >= 70 ? `${p.chalkPct}% chalk` : p.chalkPct <= 45 ? `${100 - p.chalkPct}% chaos` : `${p.chalkPct}% chalk`}</div>
          </div>
        ))}
        <div className="stat">
          <div className="kicker">Deepest Cinderella</div>
          {st.cinderella ? (
            <>
              <div style={{ fontWeight: 700, marginTop: 6 }}>
                <span className="display" style={{ color: 'var(--gold)', marginRight: 6 }}>#{st.cinderella.entry.seed}</span>
                {st.cinderella.entry.song.title}
              </div>
              <div className="small muted">Reached the {st.cinderella.reached}</div>
            </>
          ) : (
            <div className="small muted" style={{ marginTop: 6 }}>No glass slippers this time.</div>
          )}
        </div>
        <div className="stat">
          <div className="kicker">Most represented</div>
          <div className="v" style={{ fontSize: 20 }}>
            {st.topArtist?.name ?? '—'}
          </div>
          <div className="small muted">{st.topArtist ? `${st.topArtist.count} songs` : ''}</div>
        </div>
        {(['left', 'right'] as const).map((h) => (
          <div className="stat" key={h}>
            <div className="kicker">Avg year · {v.halfOwner(h)?.name}’s half</div>
            <div className="v">{st.avgYear[h] ?? '—'}</div>
          </div>
        ))}
        <div className="stat">
          <div className="kicker">Oldest</div>
          <div className="small" style={{ fontWeight: 700, marginTop: 6 }}>{st.oldest?.song.title}</div>
          <div className="small muted">{st.oldest?.song.year}</div>
        </div>
        <div className="stat">
          <div className="kicker">Newest</div>
          <div className="small" style={{ fontWeight: 700, marginTop: 6 }}>{st.newest?.song.title}</div>
          <div className="small muted">{st.newest?.song.year}</div>
        </div>
      </div>
    </div>
  );
}

export function Wrapup({ v }: { v: View }) {
  const s = v.s;
  const nav = useNavigate();
  const toast = useToast();
  const { run, busy } = useAction();
  return (
    <div className="stack" style={{ gap: 22 }}>
      <ChampionHero v={v} />
      <div className="grid-2">
        <button className="btn acid" disabled={busy} onClick={() => run(async () => toast((await shareBracketImage(v)) === 'downloaded' ? 'Image saved' : 'Shared'))}>
          <ImageDown size={16} /> Bracket image
        </button>
        <a className="btn" href={`/api/brackets/${s.id}/export`} download>
          <FileDown size={16} /> Export file
        </a>
      </div>
      <StatsPanel v={v} />
      <section>
        <h2 className="display" style={{ marginBottom: 10 }}>
          The debate
        </h2>
        <Thread v={v} />
      </section>
      <div className="poster-rule" />
      <div className="stack">
        <button className="btn hot lg block" disabled={busy} onClick={() => run(async () => nav(`/b/${(await api.post<{ id: string }>(`/api/brackets/${s.id}/rematch`)).id}`))}>
          <Repeat size={18} /> Rematch (swap halves)
        </button>
        <button className="btn block" onClick={() => nav('/new')}>
          <Plus size={16} /> New bracket
        </button>
        {!s.archivedAt && (
          <button className="btn ghost block" disabled={busy} onClick={() => run(async () => (await api.post(`/api/brackets/${s.id}/archive`, { archived: true }), nav('/')), 'Archived')}>
            <Archive size={16} /> Archive this bracket
          </button>
        )}
      </div>
    </div>
  );
}
