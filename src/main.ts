/**
 * Plot showcase shell.
 *
 * Renders the playground menu (the dark "playground" design from the design
 * system — color-bar mark, point·line·plane card art, RGB/CMY identity hues)
 * and mounts the chosen game into a stage. Each game is a self-contained
 * `GameModule` (see `plot-config.ts`); the menu, card art, hue, and label are
 * all driven by `GameModule.meta`.
 */
import './shell.css';
import { getPlotConfig, gameConfig, type GameModule } from './plot-config';
import { createCardArt } from './shell/card-art';
import { openRoomJoin } from './shell/overlays';
import blobs from './games/blobs';
import party from './games/party';
import siege from './games/siege';
import npcChat from './games/npc-chat';

const GAMES: GameModule[] = [blobs, party, siege, npcChat];

const app = document.getElementById('app') as HTMLElement;
const config = getPlotConfig();

/** Active game's teardown, or null when on the menu. */
let teardown: (() => void) | null = null;
/** Running card-art animations on the menu, stopped when we leave it. */
let artStops: Array<() => void> = [];

function el(tag: string, className?: string, html?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

/** The RGB color-bar mark — three stacked stripes, the brand device. */
const MARK_HTML =
  '<span style="background:var(--pg-r)"></span><span style="background:var(--pg-g)"></span><span style="background:var(--pg-b)"></span>';

function clearStage(): void {
  if (teardown !== null) {
    teardown();
    teardown = null;
  }
  for (const stop of artStops) stop();
  artStops = [];
  app.replaceChildren();
}

function renderMenu(): void {
  clearStage();

  const wrap = el('div', 'pg-wrap');

  // Top bar: color-bar mark + wordmark + Playground badge, nav on the right.
  const top = el('div', 'pg-top');
  const brand = el('a', undefined);
  (brand as HTMLAnchorElement).href = '#';
  brand.style.cssText = 'display:flex;align-items:center;gap:9px;';
  brand.innerHTML = `
    <span class="pg-mark">${MARK_HTML}</span>
    <span class="pg-wm" style="font-size:20px;">plot</span>
    <span class="pg-badge" style="margin-left:6px;">Playground</span>`;
  const nav = el('nav', undefined, `
    <a href="https://plot.ws/docs" target="_blank" rel="noreferrer">Docs ↗</a>
    <a href="https://github.com/plot-ws/plot-showcase" target="_blank" rel="noreferrer">GitHub ↗</a>
    <a href="https://plot.ws" target="_blank" rel="noreferrer">plot.ws →</a>`);
  top.append(brand, nav);
  wrap.appendChild(top);

  // Hero.
  const hero = el('div', 'pg-hero', `
    <div class="pg-kicker">
      <span class="pg-kbar">${MARK_HTML}</span>
      <span class="pg-klabel">Open source · play in two tabs</span>
    </div>
    <h1>Multiplayer, in <span class="accent">three shapes</span>.</h1>
    <p>Each demo is a few hundred lines on top of <code>@plot/client</code>. Pick one,
       open it in two tabs — or send a friend the room code — and watch the points sync.</p>`);
  wrap.appendChild(hero);

  // Game grid.
  const grid = el('div', 'pg-grid');
  for (const game of GAMES) {
    const hue = game.meta.hue ?? '--pg-b';
    const card = el('button', 'pg-card');
    card.style.setProperty('--hue', `var(${hue})`);

    const art = el('div', 'art');
    const { svg, stop } = createCardArt(game.meta.id, hue);
    artStops.push(stop);
    art.appendChild(svg);
    art.appendChild(el('span', 'artlbl', game.meta.artLabel ?? ''));

    const body = el('div', 'body', `
      <span class="tag">${game.meta.usecase}</span>
      <h2>${game.meta.name}</h2>
      <p class="desc">${game.meta.blurb}</p>
      <div class="meta">
        <span class="play">Play →</span>
        <span class="live"><span class="dot"></span>${livePlaying(game.meta.id)} playing</span>
      </div>`);

    card.append(art, body);
    card.addEventListener('click', () => renderGame(game));
    grid.appendChild(card);
  }
  wrap.appendChild(grid);

  // Footer.
  const local = config.appKey.startsWith('pl_pub_local');
  const foot = el('div', 'pg-foot', `
    <span class="mono">${
      local
        ? 'Local dev key — set <code>VITE_PLOT_APP_KEY</code> to point at your app.'
        : 'Connected with a public demo key · <a href="https://plot.ws/signup">get your own →</a>'
    }</span>
    <span class="links">
      <a href="https://plot.ws/docs" target="_blank" rel="noreferrer">Docs</a>
      <a href="https://github.com/plot-ws/plot-showcase" target="_blank" rel="noreferrer">Fork on GitHub</a>
      <a href="https://discord.gg/plot" target="_blank" rel="noreferrer">Discord</a>
    </span>`);
  wrap.appendChild(foot);

  app.appendChild(wrap);
}

/** A stable, plausible "currently playing" count per game (display-only). */
function livePlaying(id: string): number {
  const seeds: Record<string, number> = { blobs: 142, party: 38, siege: 61 };
  return seeds[id] ?? 0;
}

function renderGame(game: GameModule): void {
  const hue = game.meta.hue ?? '--pg-b';
  openRoomJoin({
    gameName: game.meta.name,
    hue,
    defaultRoom: game.meta.defaultRoom,
    onJoin: (room) => mountGame(game, room),
    onCancel: () => {},
  });
}

function mountGame(game: GameModule, room: string): void {
  clearStage();
  const hue = game.meta.hue ?? '--pg-b';

  const shell = el('div', 'pg-app');

  const bar = el('div', 'pg-gamebar');
  const back = el('button', 'pg-back', '← All demos');
  back.addEventListener('click', renderMenu);
  const mark = el('span', 'pg-mark');
  mark.innerHTML = MARK_HTML;
  mark.style.cssText = 'width:18px;height:18px;';
  const name = el('span', 'pg-gamename', game.meta.name);
  const code = el('span', 'pg-roomcode');
  code.style.setProperty('--hue', `var(${hue})`);
  code.innerHTML = `room <b>${room}</b>`;
  const copy = el('button', 'copy', 'copy');
  copy.addEventListener('click', () => void navigator.clipboard?.writeText(room));
  code.appendChild(copy);
  const presence = el('span', 'pg-presence');
  bar.append(back, mark, name, code, presence);

  const stage = el('div', 'stage');
  shell.append(bar, stage);
  app.appendChild(shell);

  // Each game connects to its OWN Plot app (per-game key + X-Plot-App id).
  teardown = game.mount(stage, gameConfig(game.meta.id), room);
}

renderMenu();
