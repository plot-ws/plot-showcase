/**
 * Authoritative room handler for "Caption Clash".
 *
 * Runs at tickRate 5. The handler owns the truth: clients send intents on the
 * `event` channel, the handler mutates `ctx.state`, and Plot snapshots the
 * state each tick to every client (read via `room.currentState`).
 *
 * All phase/timing decisions are delegated to the pure reducers in `logic.ts`
 * so the rules are testable and identical regardless of where they run. Timing
 * is purely tick-based (no wall-clock) for deterministic reliability.
 */
import { defineRoom } from '@plot/handler';
import type { HandlerContext } from '@plot/handler';
import {
  MAX_ROUNDS,
  TICKS_PER_SECOND,
  type Mode,
  type State,
  advance,
  applyLetter,
  deadlineReached,
  ranking,
  startMatch,
} from './logic';

/** Seconds the final scoreboard stays up before an automatic rematch. */
const OVER_SECONDS = 8;

/** Return a finished match to a clean lobby: clear the round, reset scores, and
 *  drop players who left — keeping the still-present players for a rematch. */
function returnToLobby(s: State): void {
  s.phase = 'lobby';
  s.round = 0;
  s.prompt = undefined;
  s.submissions = undefined;
  s.votes = undefined;
  s.turnOrder = undefined;
  s.activeIdx = undefined;
  s.word = undefined;
  s.deadlineTick = undefined;
  for (const id of Object.keys(s.players)) {
    const rec = s.players[id];
    if (!rec || !rec.present) delete s.players[id];
    else rec.score = 0;
  }
}

/** Client → server messages on the `event` channel. */
export type Msg =
  | { kind: 'setName'; name: string }
  | { kind: 'start'; mode: Mode }
  | { kind: 'submit'; text: string }
  | { kind: 'vote'; target: string }
  | { kind: 'play'; letter: string };

const initialState: State = {
  phase: 'lobby',
  mode: 'party',
  tick: 0,
  round: 0,
  maxRounds: MAX_ROUNDS,
  players: {},
};

/** Whether a player id is the room VIP (the host who can start a match): the
 *  first still-present player by stable id order. Derived from `state.players`
 *  so it matches the client's own VIP rule exactly (the client gates the
 *  "Start match" button the same way) — relying on `ctx.firstPlayer` instead
 *  broke this, since the platform passes an empty player list to the handler,
 *  leaving `firstPlayer` undefined and nobody ever the VIP. */
function isVip(id: string, ctx: HandlerContext<State>): boolean {
  const present = Object.keys(ctx.state.players)
    .filter((pid) => ctx.state.players[pid]?.present)
    .sort();
  return present[0] === id;
}

/** Submit every player's final score to the shared 'party' leaderboard. */
function publishScores(ctx: HandlerContext<State>): void {
  const board = ctx.leaderboard('party');
  for (const [id, rec] of Object.entries(ctx.state.players)) {
    // Fire-and-forget; failures are non-fatal to the room.
    void board.submit(id, rec.score).catch((e) => ctx.warn('leaderboard submit failed', e));
  }
}

export default defineRoom<State, Msg>({
  initialState,
  channels: {
    state: { reliable: true, ordered: true },
    event: { reliable: true, ordered: true },
  },
  tickRate: 5,

  onJoin(player, ctx) {
    const existing = ctx.state.players[player.id];
    if (existing) {
      // Rejoin: keep their score, mark present again.
      existing.present = true;
    } else {
      ctx.state.players[player.id] = { name: 'Player', score: 0, present: true };
    }
  },

  onLeave(player, ctx) {
    const s = ctx.state;
    const rec = s.players[player.id];
    if (rec) rec.present = false;
    // Don't leave a departed player's caption voteable with no author around.
    if (s.submissions) delete s.submissions[player.id];
  },

  onMessage(player, msg, ctx) {
    const s = ctx.state;
    switch (msg.kind) {
      case 'setName': {
        const rec = s.players[player.id];
        if (rec && typeof msg.name === 'string') {
          rec.name = msg.name.slice(0, 24).trim() || 'Player';
        }
        return;
      }

      case 'start': {
        if (!isVip(player.id, ctx)) return;
        if (s.phase !== 'lobby') return;
        if (msg.mode !== 'party' && msg.mode !== 'turnbased') return;
        Object.assign(s, startMatch(s, msg.mode));
        return;
      }

      case 'submit': {
        if (s.phase !== 'play' || s.mode !== 'party') return;
        if (typeof msg.text !== 'string') return;
        if (!s.submissions) s.submissions = {};
        s.submissions[player.id] = msg.text.slice(0, 140);
        return;
      }

      case 'vote': {
        if (s.phase !== 'vote' || s.mode !== 'party') return;
        if (typeof msg.target !== 'string') return;
        // Can't vote for yourself; target must have submitted.
        if (msg.target === player.id) return;
        if (!s.submissions || !(msg.target in s.submissions)) return;
        if (!s.votes) s.votes = {};
        s.votes[player.id] = msg.target;
        return;
      }

      case 'play': {
        if (s.phase !== 'play' || s.mode !== 'turnbased') return;
        if (typeof msg.letter !== 'string') return;
        const patch = applyLetter(s, player.id, msg.letter);
        if (patch) Object.assign(s, patch);
        return;
      }

      default:
        return;
    }
  },

  onTick(ctx) {
    const s = ctx.state;
    s.tick += 1;

    // In the lobby, drop players who have left so the roster stays clean — a
    // persistent room would otherwise accumulate absent "ghost" records across
    // sessions. During a match, absent players are kept (present:false) so a
    // reconnect restores their score.
    if (s.phase === 'lobby') {
      for (const id of Object.keys(s.players)) {
        if (!s.players[id]?.present) delete s.players[id];
      }
    }

    // After the results screen has been up long enough, return to a fresh
    // lobby for a rematch (scores cleared, present players kept) instead of
    // stranding everyone on the final scoreboard forever.
    if (s.phase === 'over') {
      if (deadlineReached(s)) returnToLobby(s);
      return;
    }

    if (s.phase === 'lobby') return;

    if (deadlineReached(s)) {
      const next = advance(s);
      Object.assign(s, next);
      if (next.phase === 'over') {
        publishScores(ctx);
        // Hold the results for OVER_SECONDS, then onTick returns to the lobby.
        s.deadlineTick = s.tick + OVER_SECONDS * TICKS_PER_SECOND;
      }
    }
  },
});

/** Re-exported for client convenience (winner highlight, etc.). */
export { ranking };
