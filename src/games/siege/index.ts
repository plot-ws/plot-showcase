/**
 * "Siege" — a 2–8 player co-op horde-survival showcase for an authoritative
 * Plot server. Players move with WASD around a shared arena while the server
 * spawns escalating enemy waves, owns all enemy state and damage resolution,
 * and defends a shared base. The client only predicts its own movement and
 * interpolates everyone else's positions; the rest of the world is read
 * straight from the authoritative snapshot.
 *
 * Netcode is managed by `plot.play()` — one call wires prediction (the local
 * player), interpolation (other players + enemies), reconnection, and the frame
 * loop. We only declare paths and draw in `onFrame`; `game.room` is the escape
 * hatch we use for the `gameover` broadcast.
 */
import { Plot, type FrameView } from '@plot/client';
import type { GameModule, PlotConfig } from '../../plot-config';
import { ARENA, BASE_HIT_RADIUS, PLAYER_FIRE_RANGE, dist, type Vec2 } from './logic';
import handler from './handler';
import type { State } from './handler';

/** Visual half-extent the world is drawn into (logical arena maps to this). */
const VIEW = ARENA;

/** Coerce an interpolated/corrected leaf to a Vec2, falling back to a snapshot. */
function asVec2(v: unknown, fallback: Vec2 | undefined): Vec2 | undefined {
  if (v !== undefined && v !== null && typeof v === 'object') {
    const o = v as { x?: unknown; y?: unknown };
    if (typeof o.x === 'number' && typeof o.y === 'number') return { x: o.x, y: o.y };
  }
  return fallback;
}

const mod: GameModule = {
  meta: {
    id: 'siege',
    name: 'Siege',
    usecase: 'Co-op survival',
    blurb:
      '2–8 players versus the game. The server owns wave spawning, enemy pathing, and damage — the textbook case for authoritative netcode.',
    defaultRoom: 'SIEGE1',
    hue: '--pg-r',
    artLabel: 'co-op vs. the server',
  },

  mount(host: HTMLElement, config: PlotConfig, roomCode: string): () => void {
    // --- DOM + canvas --------------------------------------------------------
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    host.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    let cssW = 0;
    let cssH = 0;
    const resize = (): void => {
      const rect = host.getBoundingClientRect();
      cssW = Math.max(1, Math.floor(rect.width));
      cssH = Math.max(1, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      if (ctx !== null) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    if (ctx !== null) drawCenteredText(ctx, 'Connecting…', '#9aa7b8', 20, 0, cssW, cssH);

    // --- Input ---------------------------------------------------------------
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent): void => {
      const k = e.key.toLowerCase();
      if (k === 'w' || k === 'a' || k === 's' || k === 'd') {
        keys.add(k);
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      keys.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // --- Connection + managed netcode ---------------------------------------
    let disposed = false;
    let teardown: (() => void) | null = null;
    let gameover: { phase: 'won' | 'lost'; score: number } | null = null;
    let lastMove = Date.now();
    const playerId = config.playerId;

    void (async () => {
      const plot = new Plot({
        appKey: config.appKey,
        appId: config.appId,
        playerId,
        apiUrl: config.apiUrl,
      });

      const game = await plot.play<State, { kind: 'move'; dx: number; dy: number; dt: number }>({
        room: roomCode,
        handler,
        predict: [{ path: 'players.{me}.pos', type: 'vec2', correctionMs: 120 }],
        interpolate: [
          { path: 'players.*.pos', type: 'vec2', renderDelay: 100 },
          { path: 'enemies.*.pos', type: 'vec2', renderDelay: 100 },
        ],
        onFrame: (view) => {
          // Sample WASD → movement intent and send it predicted.
          const now = Date.now();
          const dt = Math.min(0.05, (now - lastMove) / 1000);
          lastMove = now;
          let dx = 0;
          let dy = 0;
          if (keys.has('a')) dx -= 1;
          if (keys.has('d')) dx += 1;
          if (keys.has('w')) dy -= 1;
          if (keys.has('s')) dy += 1;
          if ((dx !== 0 || dy !== 0) && view.state?.phase === 'playing') {
            game.input({ kind: 'move', dx, dy, dt });
          }
          if (ctx !== null) draw(ctx, view, now);
        },
      });

      if (disposed) {
        game.leave();
        return;
      }
      // The server broadcasts the end state; read it via the escape hatch.
      game.room.on('message', ({ data }) => {
        const d = data as { kind?: unknown; phase?: unknown; score?: unknown };
        if (
          d.kind === 'gameover' &&
          (d.phase === 'won' || d.phase === 'lost') &&
          typeof d.score === 'number'
        ) {
          gameover = { phase: d.phase, score: d.score };
        }
      });
      teardown = () => game.leave();
    })();

    // --- Render --------------------------------------------------------------
    const draw = (g: CanvasRenderingContext2D, view: FrameView<State>, now: number): void => {
      const state = view.state;
      g.clearRect(0, 0, cssW, cssH);
      g.fillStyle = '#0b0f17';
      g.fillRect(0, 0, cssW, cssH);
      if (state === undefined || state === null) {
        drawCenteredText(g, 'Connecting…', '#9aa7b8', 20, 0, cssW, cssH);
        return;
      }

      // World → screen: fit the [-VIEW, VIEW] square into the smaller axis.
      const margin = 16;
      const size = Math.max(1, Math.min(cssW, cssH) - margin * 2);
      const scale = size / (VIEW * 2);
      const ox = cssW / 2;
      const oy = cssH / 2;
      const sx = (x: number): number => ox + x * scale;
      const sy = (y: number): number => oy + y * scale;

      // Arena border.
      g.strokeStyle = '#1d2738';
      g.lineWidth = 2;
      g.strokeRect(sx(-VIEW), sy(-VIEW), VIEW * 2 * scale, VIEW * 2 * scale);

      // --- Base ---------------------------------------------------------------
      const baseR = (BASE_HIT_RADIUS * 0.55 + (state.baseHp / 100) * baseHpRadius()) * scale;
      g.beginPath();
      g.arc(sx(0), sy(0), Math.max(6, baseR), 0, Math.PI * 2);
      g.fillStyle = state.baseHp > 0 ? '#3b82f6' : '#374151';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = '#93c5fd';
      g.stroke();

      // --- Enemies (interpolated) --------------------------------------------
      g.lineWidth = 2;
      for (const id in state.enemies) {
        const e = state.enemies[id];
        if (e === undefined) continue;
        const pos = asVec2(view.remote[`enemies.${id}.pos`], e.pos);
        if (pos === undefined) continue;
        const rad = Math.max(4, (6 + e.hp * 0.18) * scale);
        g.beginPath();
        g.arc(sx(pos.x), sy(pos.y), rad, 0, Math.PI * 2);
        g.fillStyle = '#ef4444';
        g.fill();
        g.strokeStyle = '#fca5a5';
        g.stroke();
      }

      // --- Players + fire lines ----------------------------------------------
      for (const pid in state.players) {
        const pl = state.players[pid];
        if (pl === undefined) continue;
        // Local player is predicted+corrected; remotes are interpolated.
        const pos =
          pid === playerId
            ? asVec2(view.local[`players.${pid}.pos`], pl.pos)
            : asVec2(view.remote[`players.${pid}.pos`], pl.pos);
        if (pos === undefined) continue;

        // Fire line toward the nearest in-range enemy (visual only).
        const targetId = nearestEnemyId(state, pos);
        if (targetId !== null) {
          const e = state.enemies[targetId];
          if (e !== undefined) {
            const epos = asVec2(view.remote[`enemies.${targetId}.pos`], e.pos);
            if (epos !== undefined) {
              g.beginPath();
              g.moveTo(sx(pos.x), sy(pos.y));
              g.lineTo(sx(epos.x), sy(epos.y));
              g.strokeStyle = 'rgba(250, 204, 21, 0.55)';
              g.lineWidth = 1.5;
              g.stroke();
            }
          }
        }

        g.beginPath();
        g.arc(sx(pos.x), sy(pos.y), Math.max(5, 12 * scale), 0, Math.PI * 2);
        g.fillStyle = pid === playerId ? '#22c55e' : '#86efac';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = '#bbf7d0';
        g.stroke();
      }

      drawHud(g, state);
      drawOverlay(g, state, now);
    };

    const drawHud = (g: CanvasRenderingContext2D, state: State): void => {
      const alive = Object.keys(state.players).length;
      g.font = '14px system-ui, sans-serif';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillStyle = '#e5e7eb';
      g.fillText(`Wave ${state.wave}/${state.maxWaves}`, 14, 12);
      g.fillText(`Score ${state.score}`, 14, 32);
      g.fillText(`Players ${alive}`, 14, 52);

      // Base HP bar.
      const barW = 180;
      const barH = 12;
      const bx = 14;
      const by = 76;
      g.fillStyle = '#1f2937';
      g.fillRect(bx, by, barW, barH);
      g.fillStyle = state.baseHp > 30 ? '#22c55e' : '#ef4444';
      g.fillRect(bx, by, (Math.max(0, state.baseHp) / 100) * barW, barH);
      g.strokeStyle = '#374151';
      g.lineWidth = 1;
      g.strokeRect(bx, by, barW, barH);
      g.fillStyle = '#e5e7eb';
      g.fillText(`Base ${Math.max(0, Math.round(state.baseHp))}`, bx + barW + 8, by - 1);
    };

    const drawOverlay = (g: CanvasRenderingContext2D, state: State, now: number): void => {
      const phase = gameover?.phase ?? (state.phase !== 'playing' ? state.phase : null);
      if (phase === null) return;
      g.fillStyle = 'rgba(2, 6, 12, 0.72)';
      g.fillRect(0, 0, cssW, cssH);
      const pulse = 0.6 + 0.4 * Math.sin(now / 300);
      if (phase === 'won') {
        g.fillStyle = `rgba(34, 197, 94, ${pulse})`;
        drawCenteredText(g, 'VICTORY — base held', '#bbf7d0', 28, -14, cssW, cssH);
      } else {
        g.fillStyle = `rgba(239, 68, 68, ${pulse})`;
        drawCenteredText(g, 'DEFEAT — base destroyed', '#fecaca', 28, -14, cssW, cssH);
      }
      drawCenteredText(g, `Final score ${gameover?.score ?? state.score}`, '#e5e7eb', 18, 22, cssW, cssH);
    };

    // --- Teardown ------------------------------------------------------------
    return () => {
      disposed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      ro.disconnect();
      teardown?.();
      teardown = null;
      if (canvas.parentNode === host) host.removeChild(canvas);
    };
  },
};

/** Draw centered text into a canvas. */
function drawCenteredText(
  g: CanvasRenderingContext2D,
  text: string,
  color: string,
  px: number,
  dy: number,
  cssW: number,
  cssH: number,
): void {
  g.font = `${px}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, cssW / 2, cssH / 2 + dy);
}

/** Logical radius the base grows by at full HP (purely cosmetic). */
function baseHpRadius(): number {
  return BASE_HIT_RADIUS * 0.9;
}

/** Find the id of the nearest enemy within auto-fire range of `p`. */
function nearestEnemyId(state: State, p: Vec2): string | null {
  let best: string | null = null;
  let bestD = PLAYER_FIRE_RANGE;
  for (const id in state.enemies) {
    const e = state.enemies[id];
    if (e === undefined) continue;
    const d = dist(e.pos, p);
    if (d <= bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

export default mod;
