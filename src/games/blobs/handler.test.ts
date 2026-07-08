import { describe, it, expect } from 'vitest';
import handler from './handler';
import type { BlobWorld } from './logic';

function ctx(state: BlobWorld, submits: Array<[string, number]> = []) {
  return { state, leaderboard: () => ({ submit: (id: string, s: number) => submits.push([id, s]) }) } as never;
}
const player = (id: string) => ({ id, joinedAt: 0 });

describe('Blobs — input validation', () => {
  it('rejects non-finite move input (no NaN corruption)', () => {
    const s: BlobWorld = { positions: { p1: { x: 5, y: 5 } }, mass: { p1: 12 }, pellets: [] };
    handler.onMessage!(player('p1'), { kind: 'move', dx: NaN, dy: Infinity, dt: -1 }, ctx(s));
    expect(Number.isFinite(s.positions['p1']!.x)).toBe(true);
    expect(s.positions['p1']).toEqual({ x: 5, y: 5 }); // unchanged
  });

  it('applies a valid move', () => {
    const s: BlobWorld = { positions: { p1: { x: 0, y: 0 } }, mass: { p1: 12 }, pellets: [] };
    handler.onMessage!(player('p1'), { kind: 'move', dx: 1, dy: 0, dt: 0.05 }, ctx(s));
    expect(s.positions['p1']!.x).toBeGreaterThan(0);
  });
});

describe('Blobs — leaderboard throttle', () => {
  it('does NOT submit every tick — only once per 100 ticks', () => {
    const submits: Array<[string, number]> = [];
    const s: BlobWorld = { positions: { p1: { x: 0, y: 0 } }, mass: { p1: 12 }, pellets: [] };
    const c = ctx(s, submits);
    for (let i = 0; i < 99; i++) handler.onTick!(c);
    expect(submits).toHaveLength(0); // nothing in the first 99 ticks
    handler.onTick!(c); // tick 100
    expect(submits.length).toBe(1);
    expect(submits[0]![0]).toBe('p1');
  });
});
