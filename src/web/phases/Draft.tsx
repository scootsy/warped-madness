import { useEffect, useMemo, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, MoreHorizontal, Plus, Pencil, Lock, Unlock, Wand2, BarChart3, Search, Eye, EyeOff } from 'lucide-react';
import { AppleLink, AppleMusicGlyph, PopLabel, PreviewButton, Sheet, SongRow } from '../components/ui';
import { SearchSheet, type SearchMode } from '../components/SearchSheet';
import { PopularitySheet } from '../components/PopularitySheet';
import { api } from '../lib/api';
import { useAction, useToast } from '../lib/toast';
import { slotColor, type View } from '../lib/view';
import { halfRegions } from '../../shared/bracket';
import type { Entry } from '../../shared/types';

export function Draft({ v }: { v: View }) {
  const s = v.s;
  const { run, busy } = useAction();
  const toast = useToast();
  const [search, setSearch] = useState<SearchMode | null>(null);
  const [menu, setMenu] = useState<Entry | null>(null);
  const [popEntry, setPopEntry] = useState<Entry | null>(null);
  const [rename, setRename] = useState<{ idx: number; name: string } | null>(null);
  const [keepManual, setKeepManual] = useState(true);
  const me = v.me;
  if (!me || !v.myHalf) return <OtherHalfOnly v={v} />;
  const regions = halfRegions(v.myHalf);
  const mine = s.entries.filter((e) => e.ownerSlot === me.slot);
  const need = v.per * 2;
  const full = mine.length >= need;
  const locked = !!me.lockedAt;
  const theirLocked = !!v.them?.lockedAt;
  const theirCount = s.regions.filter((r) => r.ownerSlot === v.them?.slot).reduce((n, r) => n + r.filled, 0);
  const haveNumbers = mine.filter((e) => e.pop.headline).length;
  const openAdd = () => setSearch({ kind: 'add', region: regions.find((r) => s.entries.filter((e) => e.region === r).length < v.per) ?? regions[0] });

  return (
    <div className="stack" style={{ gap: 18 }}>
      {!locked && (
        <button className="btn primary lg block" onClick={openAdd} disabled={full}>
          <Search size={18} /> {full ? 'Your half is full' : 'Search Apple Music'}
        </button>
      )}

      <div className="panel stack tight">
        <div className="row between">
          <div>
            <div className="kicker">Your half</div>
            <div className="display" style={{ fontSize: 26 }}>
              {mine.length} <span className="muted">/ {need}</span>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="kicker">{v.them?.name}</div>
            <div className="display" style={{ fontSize: 26, color: slotColor(v.them?.slot) }}>
              {theirLocked ? 'Locked' : `${theirCount} / ${need}`}
            </div>
          </div>
        </div>
        <div className="progress-bar" style={{ '--slot': slotColor(me.slot) } as React.CSSProperties}>
          <i style={{ width: `${(100 * mine.length) / need}%` }} />
        </div>
        <div className="row small muted" style={{ marginTop: 4 }}>
          {s.rules.blindDraft ? <EyeOff size={14} /> : <Eye size={14} />}
          {s.rules.blindDraft ? `Blind Draft: ${v.them?.name} can’t see your songs until you both lock.` : `${v.them?.name} can see your half on the Bracket tab.`}
        </div>
      </div>

      {!locked && mine.length > 0 && (
        <div className="panel stack">
          <div className="row between">
            <h3 className="display">Seeding</h3>
            <span className="small muted">{haveNumbers}/{mine.length} have numbers</span>
          </div>
          <p className="small muted">Drag the handle to order seeds by hand, or auto-seed by popularity. Auto-seed spreads your songs across both regions in an S-curve: your top two become the two 1 seeds, the next two the 2 seeds, and so on.</p>
          <div className="row wrap">
            <button className="btn sm" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/popularity/fetch`, {}), 'Fetching numbers…')}>
              <BarChart3 size={15} /> Get numbers
            </button>
            <button className="btn sm acid" disabled={busy || !haveNumbers} onClick={() => run(() => api.post(`/api/brackets/${s.id}/auto-seed`, { keepManual }), 'Auto-seeded')}>
              <Wand2 size={15} /> Auto-seed
            </button>
          </div>
          <label className="toggle" style={{ padding: 0 }}>
            <span className="small">Keep seeds I placed by hand</span>
            <input type="checkbox" checked={keepManual} onChange={(e) => setKeepManual(e.target.checked)} />
          </label>
        </div>
      )}

      {regions.map((r) => (
        <RegionEditor
          key={r}
          v={v}
          region={r}
          locked={locked}
          onAdd={() => setSearch({ kind: 'add', region: r })}
          onMenu={setMenu}
          onPop={setPopEntry}
          onRename={() => setRename({ idx: r, name: s.regions[r].name })}
        />
      ))}

      {locked ? (
        <div className="panel stack center">
          <Lock size={22} style={{ margin: '0 auto' }} />
          <h3 className="display">Your half is locked</h3>
          <p className="small muted">{theirLocked ? 'Both halves are locked.' : `Waiting on ${v.them?.name}. You can still unlock until they lock too.`}</p>
          {!theirLocked && (
            <button className="btn" disabled={busy} onClick={() => run(() => api.post(`/api/brackets/${s.id}/unlock`))}>
              <Unlock size={16} /> Unlock
            </button>
          )}
        </div>
      ) : (
        <button
          className="btn hot lg block"
          disabled={busy || !full}
          onClick={() => {
            if (confirm(theirLocked ? `${v.them?.name} already locked. Locking now reveals the whole bracket. Lock it in?` : 'Lock your half? You can unlock until the other player locks.')) void run(() => api.post(`/api/brackets/${s.id}/lock`), 'Locked in');
          }}
        >
          <Lock size={18} /> {full ? 'Lock my half' : `Fill your half to lock (${mine.length}/${need})`}
        </button>
      )}

      <SearchSheet v={v} mode={search} onClose={() => setSearch(null)} />
      <PopularitySheet v={v} entry={popEntry} onClose={() => setPopEntry(null)} />
      <EntryMenu
        v={v}
        entry={menu}
        onClose={() => setMenu(null)}
        onReplace={(e) => {
          setMenu(null);
          setSearch({ kind: 'replace', entryId: e.id, title: e.song.title });
        }}
        onPop={(e) => {
          setMenu(null);
          setPopEntry(e);
        }}
      />
      <Sheet
        open={!!rename}
        onClose={() => setRename(null)}
        title="Rename region"
        footer={
          <button
            className="btn primary block"
            disabled={busy || !rename?.name.trim()}
            onClick={() =>
              rename &&
              run(async () => {
                await api.post(`/api/brackets/${s.id}/regions/${rename.idx}`, { name: rename.name });
                setRename(null);
                toast('Renamed');
              })
            }
          >
            Save
          </button>
        }
      >
        {rename && <input className="input" value={rename.name} maxLength={32} onChange={(e) => setRename({ ...rename, name: e.target.value })} aria-label="Region name" autoFocus />}
      </Sheet>
    </div>
  );
}

function OtherHalfOnly({ v }: { v: View }) {
  return <div className="empty-state">The players are building their halves. {v.s.rules.blindDraft ? 'Blind Draft is on, so songs stay hidden until both lock.' : 'Peek at the Bracket tab.'}</div>;
}

function RegionEditor({ v, region, locked, onAdd, onMenu, onPop, onRename }: { v: View; region: number; locked: boolean; onAdd: () => void; onMenu: (e: Entry) => void; onPop: (e: Entry) => void; onRename: () => void }) {
  const s = v.s;
  const { run } = useAction();
  const serverOrder = useMemo(() => s.entries.filter((e) => e.region === region).sort((a, b) => a.seed - b.seed), [s.entries, region]);
  const [order, setOrder] = useState(serverOrder.map((e) => e.id));
  useEffect(() => {
    setOrder(serverOrder.map((e) => e.id));
  }, [serverOrder]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const byId = new Map(serverOrder.map((e) => [e.id, e]));
  const count = serverOrder.length;

  const onDragEnd = (ev: DragEndEvent) => {
    const { active, over } = ev;
    if (!over || active.id === over.id) return;
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    setOrder(arrayMove(order, from, to));
    void run(() => api.post(`/api/brackets/${s.id}/entries/${active.id}/move`, { region, seed: to + 1 }));
  };

  return (
    <section>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <h2 className="display">{s.regions[region].name}</h2>
          {!locked && (
            <button className="icon-btn sm plain" onClick={onRename} aria-label="Rename region">
              <Pencil size={14} />
            </button>
          )}
        </div>
        <span className="chip">
          {count} of {v.per}
        </span>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <div className="list">
            {order.map((id, i) => {
              const e = byId.get(id);
              return e ? <SortableEntry key={id} e={e} seed={i + 1} locked={locked} onMenu={onMenu} onPop={onPop} /> : null;
            })}
          </div>
        </SortableContext>
      </DndContext>
      {!locked && count < v.per && (
        <div className="list" style={{ marginTop: 8 }}>
          <button className="song-row empty" onClick={onAdd}>
            <span className="seed">{count + 1}</span>
            <Plus size={18} /> Add a song ({v.per - count} open)
          </button>
        </div>
      )}
    </section>
  );
}

function SortableEntry({ e, seed, locked, onMenu, onPop }: { e: Entry; seed: number; locked: boolean; onMenu: (e: Entry) => void; onPop: (e: Entry) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: e.id, disabled: locked });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <SongRow
        song={e.song}
        seed={seed}
        slot={e.ownerSlot}
        className={isDragging ? 'dragging' : ''}
        leading={
          !locked && (
            <button className="icon-btn sm plain drag-handle" {...attributes} {...listeners} aria-label={`Drag to reseed ${e.song.title}`}>
              <GripVertical size={18} />
            </button>
          )
        }
        below={
          <>
            <PopLabel pop={e.pop} onClick={() => onPop(e)} />
            {e.seedSource === 'manual' && <span className="tag">hand-seeded</span>}
          </>
        }
        right={
          <div className="row" style={{ gap: 4 }}>
            <PreviewButton song={e.song} size="sm" />
            {locked && <AppleLink song={e.song} label={false} />}
            {!locked && (
              <button className="icon-btn sm plain" onClick={() => onMenu(e)} aria-label={`More for ${e.song.title}`}>
                <MoreHorizontal size={18} />
              </button>
            )}
          </div>
        }
      />
    </div>
  );
}

function EntryMenu({ v, entry, onClose, onReplace, onPop }: { v: View; entry: Entry | null; onClose: () => void; onReplace: (e: Entry) => void; onPop: (e: Entry) => void }) {
  const s = v.s;
  const { run, busy } = useAction();
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    setSwapping(false);
  }, [entry]);
  if (!v.myHalf) return null;
  const e = entry;
  const other = e ? halfRegions(v.myHalf).find((r) => r !== e.region)! : 0;
  const otherEntries = s.entries.filter((x) => x.region === other).sort((a, b) => a.seed - b.seed);
  const room = otherEntries.length < v.per;
  return (
    <Sheet open={!!e} onClose={onClose} title={e?.song.title}>
      {e && !swapping && (
        <div className="list">
          <button className="btn block" onClick={() => onReplace(e)}>
            Swap for a different song or version
          </button>
          <button
            className="btn block"
            disabled={busy}
            onClick={() => (room ? run(async () => (await api.post(`/api/brackets/${s.id}/entries/${e.id}/move`, { region: other, seed: otherEntries.length + 1 }), onClose())) : setSwapping(true))}
          >
            Move to {s.regions[other].name}
          </button>
          <button className="btn block" onClick={() => onPop(e)}>
            Popularity & match
          </button>
          <a className="btn block" href={e.song.url} target="_blank" rel="noopener noreferrer">
            <AppleMusicGlyph /> Open in Apple Music
          </a>
          <button className="btn danger block" disabled={busy} onClick={() => run(async () => (await api.del(`/api/brackets/${s.id}/entries/${e.id}`), onClose()))}>
            Remove from bracket
          </button>
        </div>
      )}
      {e && swapping && (
        <div className="stack">
          <p className="small muted">{s.regions[other].name} is full. Pick a song to trade places with.</p>
          <div className="list">
            {otherEntries.map((o) => (
              <SongRow key={o.id} song={o.song} seed={o.seed} slot={o.ownerSlot} onClick={() => run(async () => (await api.post(`/api/brackets/${s.id}/entries/${e.id}/move`, { region: other, seed: o.seed }), onClose()))} />
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
