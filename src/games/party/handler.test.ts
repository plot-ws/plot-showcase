import { describe, it, expect } from 'vitest';
import handler from './handler';
import type { State } from './logic';

// Minimal ctx stub — the handler only touches ctx.state (+ ctx.leaderboard on
// scoring, which these tests don't reach).
function ctx(state: State) {
  return { state, leaderboard: () => ({ submit: () => {} }) } as never;
}

function lobby(players: Record<string, { name: string; score: number; present: boolean }>): State {
  return { phase: 'lobby', tick: 0, players } as unknown as State;
}

const player = (id: string) => ({ id, joinedAt: 0 });

describe('Caption Clash — host can start', () => {
  it('the first present player (VIP) can start a match', () => {
    const s = lobby({
      p2: { name: 'B', score: 0, present: true },
      p1: { name: 'A', score: 0, present: true },
    });
    // p1 sorts first among present players → p1 is the VIP host.
    handler.onMessage!(player('p1'), { kind: 'start', mode: 'party' }, ctx(s));
    expect(s.phase).toBe('play');
  });

  it('a non-VIP player cannot start', () => {
    const s = lobby({
      p1: { name: 'A', score: 0, present: true },
      p2: { name: 'B', score: 0, present: true },
    });
    handler.onMessage!(player('p2'), { kind: 'start', mode: 'party' }, ctx(s));
    expect(s.phase).toBe('lobby');
  });

  it('a solo player is the VIP and can start (regression: firstPlayer was undefined)', () => {
    const s = lobby({ solo: { name: 'S', score: 0, present: true } });
    handler.onMessage!(player('solo'), { kind: 'start', mode: 'turnbased' }, ctx(s));
    expect(s.phase).toBe('play');
  });
});

describe('Caption Clash — lobby ghost cleanup', () => {
  it('onTick prunes absent players while in the lobby', () => {
    const s = lobby({
      here: { name: 'H', score: 0, present: true },
      ghost1: { name: 'G1', score: 3, present: false },
      ghost2: { name: 'G2', score: 5, present: false },
    });
    handler.onTick!(ctx(s));
    expect(Object.keys(s.players)).toEqual(['here']);
  });

  it('does NOT prune absent players mid-match (score preserved for rejoin)', () => {
    const s = { phase: 'play', mode: 'party', tick: 5, players: {
      here: { name: 'H', score: 0, present: true },
      dropped: { name: 'D', score: 7, present: false },
    } } as unknown as State;
    handler.onTick!(ctx(s));
    expect(s.players['dropped']).toBeDefined();
    expect(s.players['dropped']!.score).toBe(7);
  });
});

describe('Caption Clash — rematch after results', () => {
  it("returns 'over' to a fresh lobby once the results deadline passes", () => {
    const s = { phase: 'over', tick: 100, deadlineTick: 99, mode: 'party', round: 3, players: {
      a: { name: 'A', score: 300, present: true },
      b: { name: 'B', score: 100, present: false },
    } } as unknown as State;
    handler.onTick!(ctx(s));
    expect(s.phase).toBe('lobby');
    expect(s.players['a']!.score).toBe(0); // scores reset for the rematch
    expect(s.players['b']).toBeUndefined(); // absent player dropped
    expect(s.deadlineTick).toBeUndefined();
  });

  it("stays on 'over' until the deadline", () => {
    const s = { phase: 'over', tick: 50, deadlineTick: 90, players: { a: { name: 'A', score: 1, present: true } } } as unknown as State;
    handler.onTick!(ctx(s));
    expect(s.phase).toBe('over');
  });
});

describe('Caption Clash — leave cleans up submissions', () => {
  it("removes a departed player's caption so it is not left voteable", () => {
    const s = { phase: 'play', mode: 'party', tick: 3, players: {
      a: { name: 'A', score: 0, present: true },
    }, submissions: { a: 'my caption' } } as unknown as State;
    handler.onLeave!(player('a'), ctx(s));
    expect(s.players['a']!.present).toBe(false);
    expect(s.submissions!['a']).toBeUndefined();
  });
});
