import { useEffect, useState } from 'react';
import { motion, useAnimationControls } from 'motion/react';
import { Share2, Settings2 } from 'lucide-react';
import { PlayerPass, Sheet } from '../components/ui';
import { absoluteUrl, api, reducedMotion, shareOrCopy } from '../lib/api';
import { useAction, useToast } from '../lib/toast';
import { BracketForm, type FormValue } from '../pages/NewBracket';
import type { View } from '../lib/view';
import type { BracketState } from '../../shared/types';

export function Coin({ result, flipKey, onDone }: { result: 'heads' | 'tails'; flipKey: string; onDone?: () => void }) {
  const controls = useAnimationControls();
  useEffect(() => {
    const seen = localStorage.getItem(`coin:${flipKey}`);
    const end = result === 'heads' ? 1800 : 1980;
    if (seen || reducedMotion()) {
      void controls.set({ rotateY: end % 360, y: 0 });
      onDone?.();
      return;
    }
    void controls
      .start({ rotateY: [0, end], y: [0, -90, 0], transition: { duration: 2.1, ease: [0.2, 0.7, 0.3, 1] } })
      .then(() => {
        localStorage.setItem(`coin:${flipKey}`, '1');
        onDone?.();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flipKey, result]);
  return (
    <div className="coin-stage" aria-label={`Coin landed on ${result}`}>
      <motion.div className="coin" animate={controls}>
        <div className="face heads">Heads</div>
        <div className="face tails">Tails</div>
      </motion.div>
    </div>
  );
}

export function Lobby({ v }: { v: View }) {
  const s = v.s;
  const { run, busy } = useAction();
  const toast = useToast();
  const [landed, setLanded] = useState(!s.coin);
  const [editing, setEditing] = useState<FormValue | null>(null);
  const a = v.player('A')!;
  const b = v.player('B')!;
  const iAmCreator = v.me?.slot === 'A' || s.viewer.isOwner;
  const leftPlayer = v.halfOwner('left');

  const coinAt = s.coin?.at ?? null;
  useEffect(() => {
    setLanded(!coinAt);
  }, [coinAt]);

  const share = async () => {
    if (!s.links.invite) return;
    const out = await shareOrCopy(`Join my bracket: ${s.title}`, absoluteUrl(s.links.invite));
    if (out === 'copied') toast('Invite link copied — send it to your opponent');
    if (out === 'failed') toast(absoluteUrl(s.links.invite));
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="grid-2">
        <PlayerPass p={a} you={v.me?.slot === 'A'} sub={a.half ? `${a.half === 'left' ? 'Left' : 'Right'} half` : 'Joined'} />
        <PlayerPass p={b} you={v.me?.slot === 'B'} sub={b.joined ? (b.half ? `${b.half === 'left' ? 'Left' : 'Right'} half` : 'Joined') : 'Invite pending'} />
      </div>

      {s.links.invite && (
        <div className="panel stack">
          <h3 className="display">Invite your opponent</h3>
          <p className="small muted">Send this link. They pick a name and PIN and they’re in — no account on your server needed.</p>
          <button className="btn hot block" onClick={share}>
            <Share2 size={16} /> Share invite link
          </button>
        </div>
      )}

      <div className="panel stack">
        <h3 className="display">Who builds which half?</h3>
        <p className="small muted">The left half is Regions 1–2 ({s.regions[0].name}, {s.regions[1].name}). The right half is Regions 3–4 ({s.regions[2].name}, {s.regions[3].name}). You build one half and pick every winner on the other.</p>
        {s.coin && <Coin result={s.coin.result} flipKey={`${s.id}:${s.coin.at}`} onDone={() => setLanded(true)} />}
        {s.coin && landed && (
          <div className="center">
            <div className="display" style={{ fontSize: 28 }}>
              {s.coin.result}!
            </div>
            <div className="muted">{leftPlayer?.name} builds the left half.</div>
          </div>
        )}
        {!s.coin && leftPlayer && <div className="muted center">{leftPlayer.name} builds the left half (chosen by hand).</div>}
        {!s.coin && (
          <button className="btn acid lg block" disabled={busy || !v.me} onClick={() => run(() => api.post(`/api/brackets/${s.id}/coin`))}>
            Flip the coin
          </button>
        )}
        {iAmCreator && (
          <div className="row">
            <span className="small faint grow">Or choose:</span>
            <button className="btn sm" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/halves`, { leftSlot: 'A' }))}>
              {a.name} left
            </button>
            <button className="btn sm" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/halves`, { leftSlot: 'B' }))}>
              {b.name} left
            </button>
          </div>
        )}
      </div>

      <RulesSummary s={s} />
      {iAmCreator && (
        <button
          className="btn ghost"
          onClick={() =>
            setEditing({
              title: s.title,
              topic: s.topic,
              size: s.size,
              names: [a.name, b.name],
              rules: s.rules,
              regionNames: s.regions.map((r) => r.name),
            })
          }
        >
          <Settings2 size={16} /> Edit setup
        </button>
      )}

      <button className="btn primary lg block" disabled={busy || !b.joined || !s.players.every((p) => p.half) || !v.me} onClick={() => run(() => api.post(`/api/brackets/${s.id}/start-draft`))}>
        Start the draft
      </button>

      <Sheet
        open={!!editing}
        onClose={() => setEditing(null)}
        title="Edit setup"
        footer={
          <button
            className="btn primary block"
            disabled={busy}
            onClick={() =>
              editing &&
              run(async () => {
                await api.patch(`/api/brackets/${s.id}/setup`, { title: editing.title, topic: editing.topic, size: editing.size, names: editing.names, rules: editing.rules });
                await Promise.all(editing.regionNames.map((n, i) => (n !== s.regions[i].name ? api.post(`/api/brackets/${s.id}/regions/${i}`, { name: n }) : null)));
                setEditing(null);
              }, 'Setup saved')
            }
          >
            Save
          </button>
        }
      >
        {editing && (
          <div className="stack">
            <BracketForm value={editing} onChange={setEditing} editing />
            <div className="field">
              <span className="label">Region names</span>
              <div className="grid-2">
                {editing.regionNames.map((r, i) => (
                  <input key={i} className="input" aria-label={`Region ${i + 1}`} value={r} maxLength={32} onChange={(e) => setEditing({ ...editing, regionNames: editing.regionNames.map((x, j) => (j === i ? e.target.value : x)) })} />
                ))}
              </div>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

export function RulesSummary({ s }: { s: BracketState }) {
  const r = s.rules;
  const items = [
    `${s.size} songs · ${s.size / 4} per region`,
    r.artistCap ? `Max ${r.artistCap} per artist` : 'No artist limit',
    r.blindDraft ? 'Blind Draft' : 'Open draft',
    r.dupRule === 'first' ? 'Duplicates: first one in keeps it' : 'Duplicates: coin flip at reveal',
    r.pickVisibility === 'live' ? 'Live picks' : 'Sealed picks',
    r.champMethod === 'concede' ? 'Final: someone concedes' : r.champMethod === 'judge' ? 'Final: guest judge' : 'Final: by the numbers',
    `Seeding numbers: ${r.popMode === 'blend' ? 'blend' : r.popMode}`,
  ];
  return (
    <div className="panel">
      <h3 className="display">House rules</h3>
      <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
        {items.map((i) => (
          <span key={i} className="chip">
            {i}
          </span>
        ))}
      </div>
    </div>
  );
}
