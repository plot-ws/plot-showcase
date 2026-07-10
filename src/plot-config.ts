/**
 * Shared config + the game-module contract for the Plot showcase.
 *
 * Every game under `src/games/<id>/` is a self-contained module that exports a
 * `GameModule` (a `meta` descriptor + a `mount` function). The shell in
 * `main.ts` renders a menu from the metas and mounts the chosen game into a
 * host element, calling the returned teardown when the user navigates away.
 */

/** Connection settings every game needs to reach a Plot backend. */
export type PlotConfig = {
  /** Publishable app key, e.g. `pl_pub_live_xxx`, from your Plot dashboard. */
  appKey: string;
  /** App id, sent as `X-Plot-App` for multi-tenant routing. Each demo is its
   *  own Plot app, so the key + id are paired per game. */
  appId?: string;
  /** Override the API origin for local/self-hosted stacks (optional). */
  apiUrl?: string;
  /** A stable per-tab player id. */
  playerId: string;
};

/** Static description of a game, used to render the menu. */
export type GameMeta = {
  /** URL-safe id; also the folder name under `src/games/`. */
  id: string;
  /** Display name. */
  name: string;
  /** Which documented Plot use-case(s) this game showcases. */
  usecase: string;
  /** One-line pitch shown on the menu card. */
  blurb: string;
  /** Default room code to join (games are joined by a short shared code). */
  defaultRoom: string;
  /**
   * Identity-wheel hue for this game, as a playground CSS custom-property name
   * (e.g. `--pg-b`). Drives the card accent, hover glow, tag, and Play link.
   * Defaults to the blue accent when omitted.
   */
  hue?: string;
  /**
   * Short mono caption shown in the card's art viewport, naming this game's
   * *shape* of multiplayer (e.g. `many points · one plane`).
   */
  artLabel?: string;
};

/**
 * A playable game. `mount` takes the host element, the Plot connection config,
 * and the room code to join, and returns a teardown function that must close
 * the room and remove any listeners/animation loops.
 */
export type GameModule = {
  meta: GameMeta;
  mount: (host: HTMLElement, config: PlotConfig, roomCode: string) => () => void;
};

/** Read Plot connection settings from Vite env, with sensible local defaults. */
export function getPlotConfig(): PlotConfig {
  const env = import.meta.env;
  return {
    appKey: (env.VITE_PLOT_APP_KEY as string | undefined) ?? 'pl_pub_local_dev',
    apiUrl: env.VITE_PLOT_API_URL as string | undefined,
    playerId: getPlayerId(),
  };
}

/**
 * Each demo is its own Plot app (created via the dashboard), with an app id that
 * matches the game and a publishable key (safe to ship in client code). All
 * three run authoritatively — one dispatch worker per app — and the appId is
 * sent as `X-Plot-App` so the server routes to the right tenant.
 */
const GAME_APPS: Record<string, { appKey: string; appId: string }> = {
  blobs: { appKey: 'pl_pub_live_QAyEo-Vh0H3oe85uUiP_B-leg-BWB7Z2KQTlAYCPriE', appId: 'blobs' },
  party: { appKey: 'pl_pub_live_6iyGpKoJSS3TYk-xziw3MPBEmnBiKcabqP2K-FNDdDA', appId: 'party' },
  siege: { appKey: 'pl_pub_live_McaY6Kx-TtPe7zjWg-0qnbYYKGSUB8dsN_ClUSkes6A', appId: 'siege' },
  'npc-chat': { appKey: 'pl_pub_live_N4u1yTmxmOfju6mArkywP3777WvOQLW-svrQ0KIv2-8', appId: 'npc-chat' },
};

/**
 * Connection config for a specific game: its own app key + id. Falls back to
 * Blobs for any unknown game id. The appId is sent as X-Plot-App so the server
 * routes to the right tenant.
 */
export function gameConfig(gameId: string): PlotConfig {
  const base = getPlotConfig();
  const app = GAME_APPS[gameId] ?? GAME_APPS.blobs!;
  return { ...base, appKey: app.appKey, appId: app.appId };
}

/** A stable random player id, persisted for the browser session. */
function getPlayerId(): string {
  const key = 'plot.playerId';
  let id = sessionStorage.getItem(key);
  if (id === null) {
    id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
  }
  return id;
}
