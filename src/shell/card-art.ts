/**
 * Animated point·line·plane art for the menu cards.
 *
 * Each demo's card shows the *shape* of multiplayer it demonstrates, keyed by
 * game id: Blobs = many drifting points, Caption Clash = a rotating lobby ring
 * (point·line·plane), Siege = enemies converging on a co-op cluster. Unknown
 * ids fall back to a generic drifting-points field in the card's hue.
 *
 * Ported from the Plot platform design handoff (ui_kits/playground/index.html),
 * rewritten as typed, self-cleaning modules: each renderer returns a stop()
 * that cancels its animation frame so leaving the menu leaks nothing.
 */

const SVGNS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Tiny deterministic PRNG so the art is stable across renders. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

const W = 360;
const H = 150;

type Stop = () => void;

interface Drifter {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rad: number;
  node: SVGCircleElement;
}

/** Drifting-points field shared by Blobs and the generic fallback. */
function driftField(svg: SVGSVGElement, hues: string[], count: number, seed: number, opacity: number): Stop {
  const r = rng(seed);
  const nodes: Drifter[] = Array.from({ length: count }, (_, i) => {
    const rad = 3 + r() * 9;
    const hue = hues[i % hues.length] ?? hues[0] ?? '--pg-b';
    const node = el('circle', { r: rad, fill: `var(${hue})`, 'fill-opacity': opacity });
    svg.appendChild(node);
    return { x: r() * W, y: r() * H, vx: (r() - 0.5) * 0.5, vy: (r() - 0.5) * 0.5, rad, node };
  });
  let raf = 0;
  const step = (): void => {
    for (const n of nodes) {
      n.x += n.vx;
      n.y += n.vy;
      if (n.x < 0 || n.x > W) n.vx *= -1;
      if (n.y < 0 || n.y > H) n.vy *= -1;
      n.node.setAttribute('cx', n.x.toFixed(1));
      n.node.setAttribute('cy', n.y.toFixed(1));
    }
    raf = requestAnimationFrame(step);
  };
  step();
  return () => cancelAnimationFrame(raf);
}

/** Caption Clash — a central point with lines to a rotating ring (lobby). */
function captionArt(svg: SVGSVGElement): Stop {
  const cx = 180;
  const cy = 75;
  const hues = ['--pg-m', '--pg-y', '--pg-c', '--pg-b', '--pg-g', '--pg-r'];
  const spokes = Array.from({ length: 6 }, (_, i) => {
    const base = (i / 6) * Math.PI * 2;
    const line = el('line', {
      x1: cx,
      y1: cy,
      x2: cx,
      y2: cy,
      stroke: 'var(--pg-border-2)',
      'stroke-width': 1.2,
    });
    svg.appendChild(line);
    const dot = el('circle', { cx, cy, r: 8, fill: `var(${hues[i] ?? '--pg-m'})` });
    svg.appendChild(dot);
    return { base, line, dot };
  });
  svg.appendChild(el('circle', { cx, cy, r: 12, fill: 'var(--pg-m)' }));
  let t = 0;
  let raf = 0;
  const step = (): void => {
    t += 0.015;
    for (const s of spokes) {
      const a = s.base + t;
      const x = cx + Math.cos(a) * 92;
      const y = cy + Math.sin(a) * 52;
      s.line.setAttribute('x2', x.toFixed(1));
      s.line.setAttribute('y2', y.toFixed(1));
      s.dot.setAttribute('cx', x.toFixed(1));
      s.dot.setAttribute('cy', y.toFixed(1));
    }
    raf = requestAnimationFrame(step);
  };
  step();
  return () => cancelAnimationFrame(raf);
}

interface Enemy {
  x: number;
  y: number;
  node: SVGRectElement;
}

/** Siege — a co-op cluster center, enemies converging from the edges. */
function siegeArt(svg: SVGSVGElement): Stop {
  const cx = 180;
  const cy = 75;
  for (const [x, y, c] of [
    [168, 72, '--pg-g'],
    [192, 70, '--pg-b'],
    [180, 86, '--pg-c'],
  ] as const) {
    svg.appendChild(el('circle', { cx: x, cy: y, r: 6, fill: `var(${c})` }));
  }
  const r = rng(13);
  const enemies: Enemy[] = Array.from({ length: 10 }, () => {
    const edge = r();
    const x = edge < 0.5 ? r() * W : r() < 0.5 ? -10 : W + 10;
    const y = edge < 0.5 ? (r() < 0.5 ? -10 : H + 10) : r() * H;
    const node = el('rect', { width: 8, height: 8, fill: 'var(--pg-r)', 'fill-opacity': 0.9 });
    svg.appendChild(node);
    return { x, y, node };
  });
  let raf = 0;
  const step = (): void => {
    for (const n of enemies) {
      const dx = cx - n.x;
      const dy = cy - n.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 22) {
        n.x = r() * W * (r() < 0.5 ? -0.1 : 1.1);
        n.y = r() * H;
      } else {
        n.x += (dx / d) * 0.6;
        n.y += (dy / d) * 0.6;
      }
      n.node.setAttribute('x', (n.x - 4).toFixed(1));
      n.node.setAttribute('y', (n.y - 4).toFixed(1));
    }
    raf = requestAnimationFrame(step);
  };
  step();
  return () => cancelAnimationFrame(raf);
}

/**
 * Build a card-art SVG for a game and start its animation. Returns the SVG
 * element plus a stop() that cancels the animation frame.
 */
export function createCardArt(gameId: string, hue: string): { svg: SVGSVGElement; stop: Stop } {
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid slice' });
  let stop: Stop;
  switch (gameId) {
    case 'blobs':
      stop = driftField(svg, ['--pg-b', '--pg-c', '--pg-g'], 26, 7, 0.85);
      break;
    case 'party':
      stop = captionArt(svg);
      break;
    case 'siege':
      stop = siegeArt(svg);
      break;
    default:
      stop = driftField(svg, [hue], 18, 21, 0.7);
  }
  return { svg, stop };
}
