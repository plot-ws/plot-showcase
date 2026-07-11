/**
 * Authoritative server handler for "Siege".
 *
 * This is the star of the showcase: the server owns the whole simulation —
 * enemy spawning, movement, HP and damage resolution, the base, and the
 * win/loss condition. Clients only send movement intents; everything else is
 * derived here and snapshotted each tick. The handler is intentionally thin and
 * delegates all game math to the pure {@link stepWorld} in `./logic`.
 */
import { defineRoom } from '@plot/handler';
import type { HandlerContext } from '@plot/handler';
import { stepPlayer, stepWorld, type SiegeWorld } from './logic';

/** The full authoritative state: the simulated world plus a presentation phase. */
export type State = SiegeWorld & {
  phase: 'playing' | 'won' | 'lost';
  /** Director bookkeeping (tick numbers), carried in the snapshot: which wave
   *  has spawned, when the current wave cleared, and when to auto-restart after
   *  a finished game. Optional — absent until first set. */
  _spawned?: number;
  _clearedAt?: number;
  _restartAt?: number;
};

/** Messages clients may send. Only movement intents are accepted. */
export type Msg = { kind: 'move'; dx: number; dy: number; dt: number };

/** Simulation tunables (per-tick at 20Hz). */
const STEP_OPTS = { playerDamage: 6, enemySpeed: 90, baseDamage: 8 } as const;

/** Server tick length in seconds (tickRate 20 → 50ms). */
const DT = 1 / 20;

/**
 * Deterministic-ish per-room RNG seeded from the tick so spawns vary between
 * runs but never use wall-clock time (waves are tick-driven, per the contract).
 */
function makeRand(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0xffffffff;
  };
}

/** Ticks (at 20 Hz) to hold the WIN/DEFEAT screen before auto-restarting. */
const RESTART_DELAY_TICKS = 20 * 4;

/** Reset the world to a fresh siege (base full, wave 1, no enemies), keeping
 *  the connected players — respawned at full health. Used when the first player
 *  enters a stale room and to auto-restart after a finished game, so a
 *  persistent room is never stuck on an old result. */
function resetWorld(s: State): void {
  s.enemies = {};
  s.baseHp = 100;
  s.wave = 1;
  s.score = 0;
  s.phase = 'playing';
  (s as State & { _spawned?: number; _restartAt?: number })._spawned = 0;
  (s as State & { _restartAt?: number })._restartAt = undefined;
  let i = 0;
  for (const id in s.players) s.players[id] = { pos: spawnPlayerPos(i++), hp: 100 };
}

/** Place a new player near the base but offset so they don't all stack. */
function spawnPlayerPos(index: number): { x: number; y: number } {
  const angle = (index * Math.PI) / 4;
  const r = 160;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

export default defineRoom<State, Msg>({
  initialState: {
    players: {},
    enemies: {},
    baseHp: 100,
    wave: 1,
    maxWaves: 8,
    tick: 0,
    phase: 'playing',
    score: 0,
  },
  channels: {
    state: { reliable: true, ordered: true },
    event: { reliable: true, ordered: true },
  },
  tickRate: 20,

  onJoin(player, ctx: HandlerContext<State>) {
    const index = Object.keys(ctx.state.players).length;
    // Start a fresh siege when a player joins into a room that isn't actively
    // playing: either the first player into a room (index 0), OR anyone joining
    // a room parked on a WIN/DEFEAT result. A persistent room can freeze on a
    // terminal phase — the auto-restart only runs while the tick loop is alive,
    // and the loop stops once the room empties (a zero-socket room does not
    // tick), so a `won`/`lost` snapshot can be durable across an empty period.
    // Gating the reset on `index === 0` alone left the next joiner staring at
    // "DEFEAT — base destroyed" whenever a stale player record lingered
    // (abnormal drop still in its grace window, or a phantom socket), making the
    // demo look "instantly over" on join. Resetting on any non-playing phase is
    // safe: an in-progress (`playing`) room is never reset by a newcomer.
    if (index === 0 || ctx.state.phase !== 'playing') resetWorld(ctx.state);
    const spawnIndex = Object.keys(ctx.state.players).length;
    ctx.state.players[player.id] = { pos: spawnPlayerPos(spawnIndex), hp: 100 };
  },

  onMessage(player, msg, ctx: HandlerContext<State>) {
    if (msg.kind !== 'move') return;
    // Reject non-finite direction — NaN/Infinity would freeze the player at a
    // corrupt position (stepPlayer normalizes by a NaN magnitude).
    if (!Number.isFinite(msg.dx) || !Number.isFinite(msg.dy)) return;
    const p = ctx.state.players[player.id];
    if (p === undefined) return;
    const dt = Number.isFinite(msg.dt) ? Math.max(0, Math.min(msg.dt, 0.1)) : 0;
    p.pos = stepPlayer(p.pos, msg.dx, msg.dy, dt);
  },

  onTick(ctx: HandlerContext<State>) {
    const s = ctx.state;
    s.tick += 1;

    // Auto-restart a finished game so this (persistent) room stays playable for
    // the next visitor instead of being stuck forever on WIN / DEFEAT. Hold the
    // result on screen for RESTART_DELAY_TICKS, then reset to a fresh siege —
    // keeping whoever is connected, respawned at full health.
    if (s.phase === 'won' || s.phase === 'lost') {
      const w = s as State & { _restartAt?: number };
      if (w._restartAt === undefined) {
        w._restartAt = s.tick + RESTART_DELAY_TICKS;
      } else if (s.tick >= w._restartAt) {
        resetWorld(s);
      }
      return;
    }

    if (s.phase !== 'playing') return;

    stepWorld(s, DT, STEP_OPTS, makeRand(s.tick));

    // Win/loss evaluation after the step.
    const prevPhase = s.phase;
    if (s.baseHp <= 0) {
      s.baseHp = 0;
      s.phase = 'lost';
    } else if (
      s.wave >= s.maxWaves &&
      Object.keys(s.enemies).length === 0 &&
      // Only win once the final wave has actually spawned and been cleared.
      (s as SiegeWorld & { _spawned?: number })._spawned === s.maxWaves
    ) {
      s.phase = 'won';
    }

    if (s.phase !== prevPhase && (s.phase === 'won' || s.phase === 'lost')) {
      for (const id in s.players) {
        void ctx.leaderboard('siege').submit(id, s.score);
      }
      ctx.broadcast('event', { kind: 'gameover', phase: s.phase, score: s.score });
    }
  },

  onLeave(player, ctx: HandlerContext<State>) {
    delete ctx.state.players[player.id];
  },
});
