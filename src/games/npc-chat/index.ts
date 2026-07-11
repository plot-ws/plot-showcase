/**
 * "The Prancing Pony" — the AI NPC showcase module.
 *
 * A chat room where players talk to Bram, an LLM-backed tavern keeper. The AI
 * runs entirely server-side (the handler's `ctx.ai.npc().say()`); the client is
 * pure chat UI. Bram's replies stream in token-by-token via the `npcChunk`
 * event (from `say({ stream: true })`), with the final authoritative line on the
 * `event` channel.
 *
 * A few "regulars" also drift through — these are the platform's rules-based
 * Filler AI presence bots (`bot_`-prefixed players). They cost ZERO LLM tokens:
 * their ambient chatter arrives as plain `chat`-channel messages ({ text }) and
 * their comings/goings as `join`/`leave` presence, all driven server-side. We
 * render them as muted patron bubbles so the tavern feels lived-in without
 * spending anything beyond Bram's replies.
 */
import './npc-chat.css';
import { Plot, type Room } from '@plot/client';
import type { GameModule, PlotConfig } from '../../plot-config';
import { nameFor } from '../../shell/names';

type NpcEvent =
  | { kind: 'npc'; npc: string; text: string; done?: boolean; requestId?: string }
  | { kind: 'player'; from: string; text: string }
  | { kind: 'thinking' };

const game: GameModule = {
  meta: {
    id: 'npc-chat',
    name: 'The Prancing Pony',
    usecase: 'AI NPCs',
    blurb:
      'Chat with Bram, an LLM tavern keeper. Server-side inference, per-conversation memory, world lore via RAG, and live token streaming — a few lines of handler code.',
    defaultRoom: 'PONY1',
    hue: '--pg-y',
    artLabel: 'one keeper · many tales',
  },
  mount(host, config, roomCode) {
    return mountPony(host, config, roomCode);
  },
};

export default game;

function mountPony(host: HTMLElement, config: PlotConfig, roomCode: string): () => void {
  const me = config.playerId;

  const root = document.createElement('div');
  root.className = 'pony';
  root.innerHTML = `
    <div class="pony-header">
      <div class="pony-title">The Prancing Pony</div>
      <div class="pony-sub">connecting…</div>
    </div>
    <div class="pony-log" role="log" aria-live="polite"></div>
    <form class="pony-form">
      <input class="pony-input" type="text" maxlength="400" autocomplete="off"
             placeholder="Say something to Bram…" disabled />
      <button class="pony-send" type="submit" disabled>Send</button>
    </form>`;
  host.appendChild(root);

  const sub = root.querySelector('.pony-sub') as HTMLElement;
  const logEl = root.querySelector('.pony-log') as HTMLElement;
  const form = root.querySelector('.pony-form') as HTMLFormElement;
  const input = root.querySelector('.pony-input') as HTMLInputElement;
  const sendBtn = root.querySelector('.pony-send') as HTMLButtonElement;

  // Track the in-flight streamed NPC bubble so npcChunk deltas append to it.
  let streamingBubble: HTMLElement | null = null;

  // "Regulars" = the platform's Filler AI presence bots (bot_-prefixed ids).
  const isRegular = (id: string): boolean => id.startsWith('bot_');
  const regulars = new Set<string>();
  const baseSub = (): string => `You are ${nameFor(me)} · room ${roomCode}`;
  function refreshSub(): void {
    const n = regulars.size;
    sub.textContent = n > 0 ? `${baseSub()} · ${n} regular${n === 1 ? '' : 's'} by the fire` : baseSub();
  }

  const atBottom = (): boolean => logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
  const scroll = (was: boolean): void => { if (was) logEl.scrollTop = logEl.scrollHeight; };

  function bubble(cls: string, who: string, text: string): HTMLElement {
    const was = atBottom();
    const row = document.createElement('div');
    row.className = `pony-msg ${cls}`;
    const nameEl = document.createElement('div');
    nameEl.className = 'pony-who';
    nameEl.textContent = who;
    const body = document.createElement('div');
    body.className = 'pony-text';
    body.textContent = text;
    row.append(nameEl, body);
    logEl.appendChild(row);
    scroll(was);
    return body;
  }

  let room: Room | null = null;
  let disposed = false;

  void (async () => {
    try {
      room = await new Plot({
        appKey: config.appKey,
        appId: config.appId,
        playerId: me,
        apiUrl: config.apiUrl,
      }).join({ mode: 'code', roomCode });
      if (disposed) { room.leave(); return; }

      refreshSub();
      input.disabled = false;
      sendBtn.disabled = false;
      input.focus();

      room.on('message', (e) => {
        // Filler "regulars" chatter arrives as a plain chat-channel line from a
        // bot_ id (no NpcEvent `kind`). Render it as a muted patron bubble.
        if (isRegular(e.from) && e.channel === 'chat') {
          const text = (e.data as { text?: unknown } | null)?.text;
          if (typeof text === 'string' && text) bubble('regular', nameFor(e.from), text);
          return;
        }
        const ev = e.data as NpcEvent;
        if (!ev || typeof ev !== 'object') return;
        if (ev.kind === 'player') {
          if (ev.from === me) return; // our own echo — already shown optimistically
          bubble('them', nameFor(ev.from), ev.text);
        } else if (ev.kind === 'thinking') {
          if (!streamingBubble) streamingBubble = bubble('npc', 'Bram', '…');
        } else if (ev.kind === 'npc') {
          const was = atBottom();
          if (streamingBubble) { streamingBubble.textContent = ev.text; streamingBubble = null; }
          else bubble('npc', ev.npc, ev.text);
          scroll(was);
        }
      });

      // Regulars drifting in/out — update the "N regulars by the fire" subline.
      room.on('join', ({ playerId }) => {
        if (!isRegular(playerId)) return;
        regulars.add(playerId);
        refreshSub();
      });
      room.on('leave', ({ playerId }) => {
        if (!isRegular(playerId)) return;
        regulars.delete(playerId);
        refreshSub();
      });

      // Streamed tokens: append each delta to the current Bram bubble.
      room.on('npcChunk', ({ delta }) => {
        const was = atBottom();
        if (!streamingBubble) streamingBubble = bubble('npc', 'Bram', '');
        if (streamingBubble.textContent === '…') streamingBubble.textContent = '';
        streamingBubble.textContent += delta;
        scroll(was);
      });

      room.on('disconnect', ({ willRetry }) => {
        // A fresh room has no bots yet; clear so the subline is accurate on retry.
        regulars.clear();
        sub.textContent = willRetry ? 'reconnecting…' : 'disconnected';
      });
      room.on('reconnect', () => { refreshSub(); });
    } catch {
      sub.textContent = 'could not reach the tavern — try again';
    }
  })();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !room) return;
    bubble('me', nameFor(me), text); // optimistic
    room.send({ kind: 'say', text }, { channel: 'event' });
    input.value = '';
  });

  return () => {
    disposed = true;
    room?.leave();
    host.removeChild(root);
  };
}
