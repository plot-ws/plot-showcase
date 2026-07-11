import { describe, it, expect } from 'vitest';
import handler, { type State } from './handler';

function ctx(state: State) {
  return {
    state,
    leaderboard: () => ({ submit: () => {} }),
    broadcast: () => {},
  } as never;
}

function baseState(over: Partial<State>): State {
  return {
    players: {},
    enemies: {},
    baseHp: 100,
    wave: 1,
    maxWaves: 8,
    tick: 0,
    phase: 'playing',
    score: 0,
    ...over,
  } as State;
}

describe('Siege — self-healing persistent room', () => {
  it('the first player into a stale DEFEATed room gets a fresh siege', () => {
    // A persistent room left destroyed by a previous session.
    const s = baseState({ phase: 'lost', baseHp: 0, wave: 5, score: 300, enemies: { e1: { pos: { x: 0, y: 0 }, hp: 10 } } as never });
    handler.onJoin!({ id: 'p1', joinedAt: 0 }, ctx(s));
    expect(s.phase).toBe('playing');
    expect(s.baseHp).toBe(100);
    expect(s.wave).toBe(1);
    expect(s.score).toBe(0);
    expect(Object.keys(s.enemies)).toHaveLength(0);
    expect(s.players['p1']).toBeDefined();
    expect(s.players['p1']!.hp).toBe(100);
  });

  it('a player joining a room parked on DEFEAT is not left on the game-over screen (regression: instantly-over on join)', () => {
    // A persistent room whose tick-loop halted while parked on DEFEAT (a
    // zero-socket room does not tick, so the 4s auto-restart never fired) still
    // has a lingering player record from an abnormal drop / phantom socket — so
    // the newcomer is NOT index 0. Before the fix, resetWorld only ran on
    // index === 0, leaving this joiner staring at "DEFEAT — base destroyed".
    const s = baseState({
      phase: 'lost',
      baseHp: 0,
      wave: 7,
      score: 640,
      players: { phantom: { pos: { x: 10, y: 10 }, hp: 0 } } as never,
    });
    handler.onJoin!({ id: 'newcomer', joinedAt: 0 }, ctx(s));
    expect(s.phase).toBe('playing'); // fresh siege, NOT stuck on DEFEAT
    expect(s.baseHp).toBe(100);
    expect(s.wave).toBe(1);
    expect(s.score).toBe(0);
    expect(s.players['newcomer']).toBeDefined();
    expect(s.players['newcomer']!.hp).toBe(100);
  });

  it('a second player joining during the WIN/DEFEAT hold window gets a fresh siege', () => {
    // p1 present + room on the DEFEAT hold (pre auto-restart). p2 joins (index
    // !== 0). The newcomer must land in a playing game, not the results screen.
    const s = baseState({
      phase: 'lost',
      baseHp: 0,
      wave: 4,
      score: 200,
      players: { p1: { pos: { x: 0, y: 0 }, hp: 0 } } as never,
    });
    handler.onJoin!({ id: 'p2', joinedAt: 0 }, ctx(s));
    expect(s.phase).toBe('playing');
    expect(s.baseHp).toBe(100);
    expect(Object.keys(s.players).sort()).toEqual(['p1', 'p2']); // both kept, respawned
    expect(s.players['p2']!.hp).toBe(100);
  });

  it('does NOT reset a room that is actively playing when a newcomer joins', () => {
    // Guard: the broadened reset must only fire on a non-playing phase. A live
    // mid-wave game must be untouched by a second player joining.
    const s = baseState({
      phase: 'playing',
      baseHp: 55,
      wave: 3,
      score: 120,
      players: { p1: { pos: { x: 0, y: 0 }, hp: 80 } } as never,
      enemies: { 'w3-0': { pos: { x: 100, y: 0 }, hp: 20 } } as never,
    });
    handler.onJoin!({ id: 'p2', joinedAt: 0 }, ctx(s));
    expect(s.phase).toBe('playing');
    expect(s.baseHp).toBe(55); // unchanged
    expect(s.wave).toBe(3); // unchanged
    expect(s.score).toBe(120); // unchanged
    expect(Object.keys(s.enemies)).toHaveLength(1); // wave preserved
    expect(s.players['p1']!.hp).toBe(80); // existing player NOT respawned
    expect(s.players['p2']).toBeDefined();
  });

  it('auto-restarts a finished game after the hold delay', () => {
    const s = baseState({ phase: 'lost', baseHp: 0, wave: 6, score: 500, players: { p1: { pos: { x: 10, y: 10 }, hp: 0 } } as never });
    // First terminal tick arms the restart timer; state stays 'lost'.
    handler.onTick!(ctx(s));
    expect(s.phase).toBe('lost');
    // Advance past the hold window (4s @ 20Hz = 80 ticks) and tick again.
    s.tick += 90;
    handler.onTick!(ctx(s));
    expect(s.phase).toBe('playing');
    expect(s.baseHp).toBe(100);
    expect(s.wave).toBe(1);
    expect(s.players['p1']!.hp).toBe(100); // kept + respawned at full health
  });

  it('does not restart before the hold delay elapses', () => {
    const s = baseState({ phase: 'won', wave: 8, score: 900 });
    handler.onTick!(ctx(s)); // arms timer at tick+80
    s.tick += 10;
    handler.onTick!(ctx(s));
    expect(s.phase).toBe('won');
  });

  it('rejects non-finite move input (no NaN position corruption)', () => {
    const s = baseState({ players: { p1: { pos: { x: 5, y: 5 }, hp: 100 } } as never });
    handler.onMessage!({ id: 'p1', joinedAt: 0 }, { kind: 'move', dx: NaN, dy: Infinity, dt: 0.05 }, ctx(s));
    expect(s.players['p1']!.pos).toEqual({ x: 5, y: 5 }); // unchanged
  });
});
