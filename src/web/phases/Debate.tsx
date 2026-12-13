import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import { Send, Share2, Flag, BarChart3, Gavel } from 'lucide-react';
import { AppleLink, Art, PopLabel, PreviewButton, Seed, UpsetStamp } from '../components/ui';
import { MatchupCard } from '../components/Bracket';
import { absoluteUrl, api, shareOrCopy } from '../lib/api';
import { useAction, useToast } from '../lib/toast';
import { pathOf, slotColor, type View } from '../lib/view';
import { halfFinalRound, roundName } from '../../shared/bracket';
import type { Entry } from '../../shared/types';

export function FinalistCard({ v, e }: { v: View; e: Entry }) {
  const path = pathOf(v, e.id).filter((p) => p.round <= halfFinalRound(v.s.size));
  return (
    <div className="panel stack tight" style={{ borderColor: slotColor(e.ownerSlot), padding: 12 }}>
      <Art song={e.song} size={200} radius={12} className="finalist-art" />
      <div className="row" style={{ gap: 6 }}>
        <Seed n={e.seed} slot={e.ownerSlot} />
        <span className="tiny muted trunc">{v.player(e.ownerSlot)?.name}’s song</span>
      </div>
      <div className="display" style={{ fontSize: 22, lineHeight: 1.05 }}>
        {e.song.title}
      </div>
      <div className="small muted trunc">
        {e.song.artist} · {e.song.year}
      </div>
      <PopLabel pop={e.pop} />
      <div className="row" style={{ gap: 6 }}>
        <PreviewButton song={e.song} size="sm" />
        <AppleLink song={e.song} />
      </div>
      <div className="divider" style={{ margin: '6px 0' }} />
      <div className="kicker">Road to the final</div>
      <ol className="stack tight" style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
        {path.map((p) => (
          <li key={p.round} className="small">
            <div className="row" style={{ gap: 6 }}>
              <span className="faint tiny" style={{ width: 54, flex: 'none' }}>
                {roundName(v.s.size, p.round).replace('Round of ', 'R')}
              </span>
              <span className="trunc grow">
                beat <strong>{p.beat?.song.title}</strong> ({p.beat?.seed})
              </span>
              {v.isUpset(p.game) && <UpsetStamp small />}
            </div>
            {p.hotTake && <div className="hot-take" style={{ fontSize: 13, marginLeft: 60 }}>“{p.hotTake}”</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Thread({ v, judgeToken, judgeName }: { v: View; judgeToken?: string; judgeName?: string }) {
  const s = v.s;
  const { run, busy } = useAction();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [s.posts.length]);
  const canPost = !s.archivedAt && (s.phase === 'championship' || s.phase === 'complete') && (!!v.me || !!judgeToken);
  return (
    <div className="stack">
      <div className="list">
        {s.posts.length === 0 && <div className="small faint">No arguments yet. Open with your best shot.</div>}
        {s.posts.map((p) => (
          <motion.div key={p.id} className={`post ${p.authorSlot === 'A' ? 'a' : p.authorSlot === 'B' ? 'b' : 'judge'}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            <div className="row between tiny">
              <strong style={{ color: p.authorSlot === 'judge' ? 'var(--gold)' : slotColor(p.authorSlot) }}>{p.author}</strong>
              <span className="faint">{new Date(p.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{p.body}</div>
          </motion.div>
        ))}
        <div ref={end} />
      </div>
      {canPost && (
        <form
          className="row"
          style={{ alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            void run(async () => {
              if (judgeToken) await api.post(`/api/judge/${judgeToken}/posts`, { body: text, name: judgeName ?? '' });
              else await api.post(`/api/brackets/${s.id}/posts`, { body: text });
              setText('');
            });
          }}
        >
          <textarea className="input" rows={2} placeholder="Make your case…" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} aria-label="Your argument" />
          <button className="icon-btn" disabled={busy || !text.trim()} aria-label="Post">
            <Send size={17} />
          </button>
        </form>
      )}
    </div>
  );
}

/** Sealed mode: once both are done, reveal every pick round by round. */
export function PickReveal({ v, onDone }: { v: View; onDone: () => void }) {
  const [round, setRound] = useState(1);
  const last = halfFinalRound(v.s.size);
  const games = v.games[round - 1];
  const upsets = games.filter((g) => v.isUpset(g)).length;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between">
        <div>
          <div className="kicker" style={{ color: 'var(--acid)' }}>
            The picks are in · round {round} of {last}
          </div>
          <motion.h1 key={round} className="display" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} style={{ fontSize: 38 }}>
            {roundName(v.s.size, round)}
          </motion.h1>
          <div className="small muted">{upsets ? `${upsets} upset${upsets > 1 ? 's' : ''}` : 'All chalk'}</div>
        </div>
        <button className="btn sm ghost" onClick={onDone}>
          Skip
        </button>
      </div>
      <div className="list">
        {games.map((g, i) => (
          <motion.div key={g.key} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.06, 1.2) }}>
            <MatchupCard v={v} g={g} />
          </motion.div>
        ))}
      </div>
      <button className="btn primary lg block" onClick={() => (round < last ? setRound(round + 1) : onDone())}>
        {round < last ? `Reveal ${roundName(v.s.size, round + 1)}` : 'Into the Debate Room'}
      </button>
    </div>
  );
}

export function Debate({ v }: { v: View }) {
  const s = v.s;
  const toast = useToast();
  const { run, busy } = useAction();
  const sealedKey = `pickreveal:${s.id}`;
  const [revealing, setRevealing] = useState(() => s.rules.pickVisibility === 'sealed' && !localStorage.getItem(sealedKey));
  const a = v.finalGame.a ? v.byId.get(v.finalGame.a) : undefined;
  const b = v.finalGame.b ? v.byId.get(v.finalGame.b) : undefined;
  if (revealing)
    return (
      <PickReveal
        v={v}
        onDone={() => {
          localStorage.setItem(sealedKey, '1');
          setRevealing(false);
        }}
      />
    );
  if (!a || !b) return <div className="empty-state">Waiting for the finalists.</div>;
  const left = a.region < 2 ? a : b;
  const right = left === a ? b : a;
  const myFinalist = v.me ? (a.ownerSlot === v.me.slot ? a : b) : null;
  const theirFinalist = myFinalist ? (myFinalist === a ? b : a) : null;
  const method = s.rules.champMethod;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="center">
        <div className="kicker" style={{ color: 'var(--gold)' }}>The Debate Room</div>
        <h1 className="display" style={{ fontSize: 40 }}>
          The Final
        </h1>
        <p className="small muted">Each finalist was chosen by the other player. Now argue.</p>
      </div>
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <FinalistCard v={v} e={left} />
        <FinalistCard v={v} e={right} />
      </div>

      <div className="panel stack">
        <div className="row">
          {method === 'concede' ? <Flag size={18} /> : method === 'judge' ? <Gavel size={18} /> : <BarChart3 size={18} />}
          <h3 className="display">{method === 'concede' ? 'Settled by concession' : method === 'judge' ? 'Settled by a guest judge' : 'Settled by the numbers'}</h3>
        </div>
        {method === 'concede' && myFinalist && theirFinalist && (
          <>
            <p className="small muted">When someone’s had enough, they concede and the other song takes the crown.</p>
            <button className="btn danger block" disabled={busy} onClick={() => confirm(`Concede? “${theirFinalist.song.title}” becomes champion.`) && run(() => api.post(`/api/brackets/${s.id}/concede`))}>
              I concede — “{theirFinalist.song.title}” wins
            </button>
          </>
        )}
        {method === 'judge' && (
          <>
            <p className="small muted">Send the judge link to someone you both trust. They hear the arguments and cast one vote.</p>
            {s.judgeVote ? <div>Judge {s.judgeVote.name} has voted.</div> : null}
            {s.links.judge && (
              <button
                className="btn acid block"
                onClick={async () => {
                  const r = await shareOrCopy(`Judge our final: ${s.title}`, absoluteUrl(s.links.judge!));
                  if (r === 'copied') toast('Judge link copied');
                }}
              >
                <Share2 size={16} /> Share the judge link
              </button>
            )}
          </>
        )}
        {method === 'popularity' && (
          <>
            <p className="small muted">The bigger number wins, using the same source for both songs: {a.pop.headline?.label ?? '—'} vs {b.pop.headline?.label ?? '—'}.</p>
            <button className="btn acid block" disabled={busy || !v.me} onClick={() => confirm('Settle it by the numbers? This crowns the champion.') && run(() => api.post(`/api/brackets/${s.id}/settle-by-numbers`))}>
              Settle it by the numbers
            </button>
          </>
        )}
      </div>

      <section>
        <h2 className="display" style={{ marginBottom: 10 }}>
          Arguments
        </h2>
        <Thread v={v} />
      </section>
    </div>
  );
}

export const finalistStyle = (e: Entry): CSSProperties => ({ borderColor: slotColor(e.ownerSlot) });
