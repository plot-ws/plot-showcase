/**
 * Authoritative room handler for Blobs.
 *
 * Runs server-side (and locally, via `room.attachHandler`, for client-side
 * prediction). It owns the world: players spawn on join, movement is applied
 * from `move` messages, eating is resolved every tick, and players are removed
 * on leave. All game maths lives in the pure `./logic` module.
 */
import { defineRoom } from '@plot/handler';
import {
  type BlobWorld,
  resolveEat,
  spawnPoint,
  stepMove,
} from './logic';

/** The single client→server message: a desired movement vector over `dt`. */
type BlobMsg = { kind: 'move'; dx: number; dy: number; dt: number };

/** Starting mass for a freshly-spawned blob. */
const START_MASS = 12;

/** How often (in ticks, at 20 Hz) to report scores to the leaderboard. Reporting
 *  every tick would be 20 × player-count submits/sec — enough to hammer the
 *  backend. Every 100 ticks = one submit per player per 5s, which is plenty for
 *  a live standings board. */
const LEADERBOARD_EVERY_TICKS = 100;

export const handler = defineRoom<BlobWorld, BlobMsg>({
  initialState: { positions: {}, mass: {}, pellets: [] },
  channels: {
    state: { reliable: true, ordered: true },
    event: { reliable: true, ordered: true },
  },
  tickRate: 20,
  onJoin(player, ctx) {
    ctx.state.positions[player.id] = spawnPoint();
    ctx.state.mass[player.id] = START_MASS;
  },
  onMessage(player, msg, ctx) {
    if (msg.kind !== 'move') return;
    // Reject non-finite input (NaN/Infinity from a buggy or hostile client) —
    // a single bad move would otherwise turn the position into NaN and corrupt
    // collision, rendering, and leaderboard scores irrecoverably.
    if (!Number.isFinite(msg.dx) || !Number.isFinite(msg.dy) || !Number.isFinite(msg.dt)) return;
    const pos = ctx.state.positions[player.id];
    if (pos === undefined) return;
    const mass = ctx.state.mass[player.id] ?? START_MASS;
    ctx.state.positions[player.id] = stepMove(
      pos,
      msg.dx,
      msg.dy,
      msg.dt,
      mass,
    );
  },
  onTick(ctx) {
    const w = ctx.state as BlobWorld & { _tick?: number };
    w._tick = (w._tick ?? 0) + 1;
    const report = w._tick % LEADERBOARD_EVERY_TICKS === 0;
    resolveEat(
      ctx.state,
      report
        ? (id, score) => {
            void ctx.leaderboard('blobs').submit(id, score);
          }
        : undefined,
    );
  },
  onLeave(player, ctx) {
    delete ctx.state.positions[player.id];
    delete ctx.state.mass[player.id];
  },
});

export default handler;
