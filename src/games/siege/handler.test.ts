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
