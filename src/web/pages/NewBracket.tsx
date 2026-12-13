import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { useAction } from '../lib/toast';
import { DEFAULT_REGION_NAMES } from '../../shared/bracket';
import type { BracketSize, Rules } from '../../shared/types';

export interface FormValue {
  title: string;
  topic: string;
  size: BracketSize;
  names: [string, string];
  rules: Rules;
  regionNames: string[];
}

export const DEFAULT_FORM = (myName: string): FormValue => ({
  title: 'Warped Madness',
  topic: 'Pop punk, emo, screamo & post-hardcore',
  size: 64,
  names: [myName, ''],
  rules: { artistCap: 2, blindDraft: false, dupRule: 'first', pickVisibility: 'live', champMethod: 'concede', popMode: 'blend' },
  regionNames: [...DEFAULT_REGION_NAMES],
});

function Seg<T extends string | number | null>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={String(o.v)} aria-pressed={o.v === value} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The setup form, shared by “new bracket” and “edit setup” in the lobby. */
export function BracketForm({ value, onChange, editing }: { value: FormValue; onChange: (v: FormValue) => void; editing?: boolean }) {
  const { sources } = useSession();
  const set = <K extends keyof FormValue>(k: K, v: FormValue[K]) => onChange({ ...value, [k]: v });
  const rule = <K extends keyof Rules>(k: K, v: Rules[K]) => onChange({ ...value, rules: { ...value.rules, [k]: v } });
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="field">
        <label htmlFor="title">Bracket title</label>
        <input id="title" className="input" value={value.title} onChange={(e) => set('title', e.target.value)} maxLength={80} />
      </div>
      <div className="field">
        <label htmlFor="topic">Topic</label>
        <input id="topic" className="input" value={value.topic} onChange={(e) => set('topic', e.target.value)} maxLength={120} />
      </div>
      <div className="field">
        <span className="label">Size</span>
        <Seg label="Size" value={value.size} onChange={(v) => set('size', v)} options={[{ v: 64, label: '64 songs' }, { v: 32, label: '32' }, { v: 16, label: '16' }]} />
        <span className="small faint">Four regions of {value.size / 4}. Each player builds two.</span>
      </div>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="n1">You</label>
          <input id="n1" className="input" value={value.names[0]} onChange={(e) => set('names', [e.target.value, value.names[1]])} maxLength={24} />
        </div>
        <div className="field">
          <label htmlFor="n2">Opponent</label>
          <input id="n2" className="input" placeholder="Player 2" value={value.names[1]} onChange={(e) => set('names', [value.names[0], e.target.value])} maxLength={24} />
        </div>
      </div>
      {!editing && (
        <div className="field">
          <span className="label">Region names</span>
          <div className="grid-2">
            {value.regionNames.map((r, i) => (
              <input
                key={i}
                className="input"
                aria-label={`Region ${i + 1} name`}
                value={r}
                maxLength={32}
                onChange={(e) => set('regionNames', value.regionNames.map((x, j) => (j === i ? e.target.value : x)))}
              />
            ))}
          </div>
          <span className="small faint">Regions 1–2 make the left half, 3–4 the right. Players can rename their own later.</span>
        </div>
      )}

      <div className="poster-rule" style={{ margin: '4px 0' }} />
      <h3 className="display">Rules</h3>
      <div className="field">
        <span className="label">Max songs per artist (per player)</span>
        <Seg label="Artist cap" value={value.rules.artistCap} onChange={(v) => rule('artistCap', v)} options={[{ v: 1, label: '1' }, { v: 2, label: '2' }, { v: 3, label: '3' }, { v: null, label: 'No limit' }]} />
      </div>
      <label className="toggle">
        <span>
          <strong>Blind Draft</strong>
          <div className="small muted">Hide each half from the other player until both lock.</div>
        </span>
        <input type="checkbox" checked={value.rules.blindDraft} onChange={(e) => rule('blindDraft', e.target.checked)} />
      </label>
      <div className="field">
        <span className="label">If both players pick the same song</span>
        <Seg label="Duplicate rule" value={value.rules.dupRule} onChange={(v) => rule('dupRule', v)} options={[{ v: 'first', label: 'First one in keeps it' }, { v: 'coinflip', label: 'Coin flip at reveal' }]} />
        <span className="small faint">Different versions (live, acoustic, remaster, re-recording) count as the same song.</span>
      </div>
      <div className="field">
        <span className="label">Pick visibility</span>
        <Seg label="Pick visibility" value={value.rules.pickVisibility} onChange={(v) => rule('pickVisibility', v)} options={[{ v: 'live', label: 'Live' }, { v: 'sealed', label: 'Sealed' }]} />
        <span className="small faint">{value.rules.pickVisibility === 'live' ? 'Picks show up for the other player as they land.' : 'Nobody sees picks until both are done; then they’re revealed round by round.'}</span>
      </div>
      <div className="field">
        <span className="label">How the champion is crowned</span>
        <Seg
          label="Championship method"
          value={value.rules.champMethod}
          onChange={(v) => rule('champMethod', v)}
          options={[
            { v: 'concede', label: 'Someone concedes' },
            { v: 'judge', label: 'Guest judge' },
            { v: 'popularity', label: 'By the numbers' },
          ]}
        />
      </div>
      <div className="field">
        <span className="label">Popularity numbers for auto-seeding</span>
        <Seg
          label="Popularity source"
          value={value.rules.popMode}
          onChange={(v) => rule('popMode', v)}
          options={[
            { v: 'blend', label: 'Blend' },
            ...(sources.includes('lastfm') ? [{ v: 'lastfm' as const, label: 'Last.fm' }] : []),
            ...(sources.includes('youtube') ? [{ v: 'youtube' as const, label: 'YouTube' }] : []),
            { v: 'deezer' as const, label: 'Deezer' },
          ]}
        />
        <span className="small faint">Available on this server: {sources.map((s) => (s === 'lastfm' ? 'Last.fm' : s === 'youtube' ? 'YouTube' : 'Deezer')).join(', ')}.</span>
      </div>
    </div>
  );
}

export function NewBracket() {
  const { user } = useSession();
  const nav = useNavigate();
  const [value, setValue] = useState<FormValue>(DEFAULT_FORM(user?.name ?? ''));
  const { run, busy } = useAction();
  const create = () =>
    run(async () => {
      const r = await api.post<{ id: string }>('/api/brackets', value);
      nav(`/b/${r.id}`);
    });
  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 14 }}>
        <Link to="/" className="icon-btn" aria-label="Back">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="display" style={{ fontSize: 34 }}>
          New bracket
        </h1>
      </div>
      <BracketForm value={value} onChange={setValue} />
      <div className="spacer" />
      <button className="btn hot lg block" disabled={busy} onClick={create}>
        Create & get invite link
      </button>
    </div>
  );
}
