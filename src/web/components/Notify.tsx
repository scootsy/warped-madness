// Notifications on this device, and nudging the other player.
import { useEffect, useState } from 'react';
import { Bell, BellOff, MessageSquareText, Send, Share, X } from 'lucide-react';
import { absoluteUrl, api, copyText } from '../lib/api';
import { disablePush, enablePush, isIOS, pushStatus, type PushStatus } from '../lib/push';
import { useAction, useToast } from '../lib/toast';
import { Sheet } from './ui';
import type { View } from '../lib/view';
import { pickableGames } from '../../shared/bracket';
import type { PlayerSlot } from '../../shared/types';

export function usePushStatus() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const refresh = () => {
    void pushStatus().then(setStatus);
  };
  useEffect(() => {
    refresh();
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return { status, refresh };
}

function HowToInstall() {
  return (
    <ol className="small muted" style={{ margin: '4px 0 0', paddingLeft: 20, lineHeight: 1.5 }}>
      <li>
        In Safari, tap <Share size={13} style={{ verticalAlign: '-2px' }} /> <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
      </li>
      <li>Open Warped Madness from your Home Screen and sign in there (name and PIN).</li>
      <li>Come back here and turn notifications on.</li>
    </ol>
  );
}

function Explain({ status }: { status: PushStatus }) {
  switch (status) {
    case 'needs-install':
      return (
        <>
          <p className="small muted">On iPhone, notifications only work in the Home Screen app:</p>
          <HowToInstall />
        </>
      );
    case 'denied':
      return (
        <p className="small muted">
          Notifications are blocked for this app. {isIOS() ? 'Turn them on in the iPhone’s Settings → Notifications → Warped Madness.' : 'Allow them in this site’s settings in your browser (the icon next to the address).'}
        </p>
      );
    case 'insecure':
      return <p className="small muted">Notifications need the secure https:// address of the app.</p>;
    case 'unsupported':
      return <p className="small muted">This browser can’t show notifications. On iPhone, use the Home Screen app (iOS 16.4 or newer).</p>;
    default:
      return null;
  }
}

/** Settings panel for the Me page. */
export function NotifySettings() {
  const { status, refresh } = usePushStatus();
  const { run, busy } = useAction();
  if (!status) return null;
  return (
    <div className="panel section stack">
      <div className="row">
        {status === 'on' ? <Bell size={18} /> : <BellOff size={18} />}
        <h3 className="display">Notifications</h3>
      </div>
      {status === 'on' ? (
        <>
          <p className="small muted">On for this device. You’ll hear when it’s your turn, when your opponent posts in the Debate Room, and when there’s a champion.</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn" disabled={busy} onClick={() => run(async () => {
              const r = await api.post<{ sent: number }>('/api/push/test');
              if (!r.sent) throw new Error('The test didn’t go through. Try turning notifications off and on again.');
            }, 'Test sent')}>
              <Send size={16} /> Send a test
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => run(async () => (await disablePush(), refresh()), 'Notifications off for this device')}>
              Turn off
            </button>
          </div>
        </>
      ) : status === 'off' ? (
        <>
          <p className="small muted">Get a notification when it’s your turn, so neither of you has to keep checking.</p>
          <button className="btn acid" disabled={busy} onClick={() => run(async () => (await enablePush(), refresh()), 'Notifications on')}>
            <Bell size={16} /> Turn on notifications
          </button>
        </>
      ) : (
        <Explain status={status} />
      )}
    </div>
  );
}

const DISMISS_KEY = 'wm:notify-prompt-dismissed';

/** A one-time card on the bracket page that offers to turn notifications on. */
export function NotifyPrompt() {
  const { status, refresh } = usePushStatus();
  const { run, busy } = useAction();
  const [hidden, setHidden] = useState(() => !!localStorage.getItem(DISMISS_KEY));
  if (hidden || (status !== 'off' && status !== 'needs-install')) return null;
  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setHidden(true);
  };
  return (
    <div className="banner acid stack tight" style={{ position: 'relative', marginBottom: 14 }}>
      <button className="icon-btn sm plain" style={{ position: 'absolute', top: 6, right: 6 }} onClick={dismiss} aria-label="Not now">
        <X size={16} />
      </button>
      <div className="row" style={{ gap: 8, paddingRight: 30 }}>
        <Bell size={16} />
        <strong>Know when it’s your turn</strong>
      </div>
      {status === 'off' ? (
        <>
          <span className="small muted">Play at your own pace. You’ll get a notification when the other player makes a move.</span>
          <button className="btn acid sm" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => run(async () => (await enablePush(), refresh(), dismiss()), 'Notifications on')}>
            Turn on notifications
          </button>
        </>
      ) : (
        <>
          <span className="small muted">On iPhone, notifications need the Home Screen app:</span>
          <HowToInstall />
        </>
      )}
    </div>
  );
}

/** What a player still has to do, phrased for a text message. */
/** The next step is one either player can take, so there's nobody to nudge. */
function eitherCanMove(v: View): boolean {
  if (v.s.phase === 'setup') return v.s.players.every((p) => p.joined);
  if (v.s.phase === 'reveal') return v.s.duplicates.every((d) => d.status === 'resolved');
  return false;
}

export function owesText(v: View, slot: PlayerSlot, they = false): string {
  const your = they ? 'their' : 'your';
  const s = v.s;
  const p = v.player(slot);
  switch (s.phase) {
    case 'setup':
      return s.players.every((x) => x.half) ? 'start the draft' : 'flip the coin to pick halves';
    case 'draft': {
      const have = s.regions.filter((r) => r.ownerSlot === slot).reduce((n, r) => n + r.filled, 0);
      return have < v.per * 2 ? `finish ${your} half (${have} of ${v.per * 2} songs) and lock it` : `lock ${your} half`;
    }
    case 'reveal':
      return 'settle the duplicate song';
    case 'picks': {
      if (!p?.half) return `make ${your} picks`;
      const half = p.half === 'left' ? 'right' : 'left';
      const open = pickableGames(s.size, v.games, half).filter((g) => !g.winner).length;
      // Sealed picks hide the other player's games from me, so only give a count when it's real.
      return open && !s.picksHidden ? `pick the last ${open} matchup${open === 1 ? '' : 's'}` : `make ${your} picks`;
    }
    case 'championship':
      return `make ${your} case in the Debate Room`;
    default:
      return 'take a look';
  }
}

/** "Nudge Mike": a push notification if they have them on, or a ready-to-send text. */
export function NudgeButton({ v }: { v: View }) {
  const [open, setOpen] = useState(false);
  const me = v.me;
  const other = me ? v.player(me.slot === 'A' ? 'B' : 'A') : undefined;
  if (!me || !other?.joined || v.s.archivedAt || v.s.phase === 'complete' || !v.waitingOn.includes(other.slot) || eitherCanMove(v)) return null;
  return (
    <>
      <button className="btn sm ghost" style={{ marginLeft: 'auto', flex: 'none', minHeight: 32, padding: '0 12px' }} onClick={() => setOpen(true)}>
        👋 Nudge {other.name}
      </button>
      <NudgeSheet v={v} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function NudgeSheet({ v, open, onClose }: { v: View; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { run, busy } = useAction();
  const me = v.me!;
  const other = v.player(me.slot === 'A' ? 'B' : 'A')!;
  const link = absoluteUrl(`/b/${v.s.id}`);
  const message = `👋 Your turn in ${v.s.title}: ${owesText(v, other.slot)}. ${link}`;

  const text = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ text: message });
        onClose();
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    if (isIOS() || /Android/.test(navigator.userAgent)) {
      window.location.href = `sms:${isIOS() ? '&' : '?'}body=${encodeURIComponent(message)}`;
      onClose();
      return;
    }
    toast((await copyText(message)) ? 'Message copied: paste it into a text' : message);
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={`Nudge ${other.name}`}>
      <div className="stack">
        <p className="small muted">The bracket is waiting on {other.name} to {owesText(v, other.slot, true)}.</p>
        {other.notify ? (
          <button
            className="btn acid block"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await api.post<{ to: string; sent: number }>(`/api/brackets/${v.s.id}/nudge`);
                if (!r.sent) throw new Error(`${r.to}’s phone didn’t take it. Try a text instead.`);
                toast(`Nudged ${r.to}`);
                onClose();
              })
            }
          >
            <Bell size={16} /> Send {other.name} a notification
          </button>
        ) : (
          <div className="banner small">{other.name} hasn’t turned on notifications yet, so a text is the way to go. (They can turn them on from the bracket page or their Me page.)</div>
        )}
        <button className={`btn block ${other.notify ? '' : 'acid'}`} onClick={() => void text()}>
          <MessageSquareText size={16} /> Send {other.name} a text
        </button>
        <div className="small faint" style={{ wordBreak: 'break-word' }}>“{message}”</div>
      </div>
    </Sheet>
  );
}
