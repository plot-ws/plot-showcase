import { QueueEntry, CorrectionType } from '@plot/handler-client';
export { CorrectionType } from '@plot/handler-client';
import { RoomDefinition } from '@plot/handler';
import { ClientEnvelope, ServerEnvelope, Channel, Profile, LeaderboardEntry, PlayerIdentity, PlayerSessionResponse, MatchMode } from '@plot/protocol';
export * from '@plot/protocol';
export { CHANNELS, DEFAULT_CHANNEL, isChannel } from '@plot/protocol';

type Snapshot = {
    ts: number;
    state: unknown;
};
type Pair = {
    a: Snapshot;
    b: Snapshot | null;
} | null;
declare class SnapshotBuffer {
    private horizonMs;
    private snapshots;
    constructor(horizonMs: number);
    push(ts: number, state: unknown): void;
    lookup(targetTs: number): Pair;
    get size(): number;
    get oldest(): Snapshot | null;
    get newest(): Snapshot | null;
    /** The snapshot just before `newest` — the other end of the last segment,
     *  used to estimate velocity when extrapolating past the newest snapshot. */
    get secondNewest(): Snapshot | null;
}

type InterpType = 'number' | 'vec2' | 'vec3' | 'quat';
type InterpolateOpts = {
    path: string;
    type: InterpType;
    renderDelay?: number;
    /** When the render target runs *past* the newest snapshot (a late/dropped
     *  packet), project forward using the last segment's velocity instead of
     *  freezing — clamped to this many ms so a long gap can't overshoot. Default
     *  0 (disabled → hold at the last value). Ignored for `quat`. */
    extrapolateMs?: number;
};

/**
 * A non-wildcard sample resolves to a single interpolated value (or null when
 * the path is absent). A wildcard sample resolves to a map keyed by the
 * resolved leaf path. Both collapse to `null` when the requested server
 * timestamp falls outside the buffer's retained horizon.
 */
type SampleResult = unknown | Record<string, unknown> | null;
/**
 * A lightweight handle bound to a fixed past server timestamp. Lets callers
 * read several paths at one frozen time without repeating the timestamp.
 * Thin wrapper over {@link sampleAt} — purely a read view over the buffer.
 */
declare class Sampler {
    private buffer;
    readonly atServerTs: number;
    constructor(buffer: SnapshotBuffer, atServerTs: number);
    sample(path: string, type: InterpType): SampleResult;
}

interface Transport {
    send(env: ClientEnvelope): void;
    close(): void;
    onMessage(handler: (env: ServerEnvelope) => void): void;
    /** Fires once when the socket closes. `clean` is true only for an intentional
     *  local close (code 1000) — an abnormal drop (1006, server 1011, …) is the
     *  Room's cue to reconnect. */
    onClose(handler: (info: {
        clean: boolean;
    }) => void): void;
}

interface LocalStore {
    get(key: string): string | null;
    set(key: string, value: string): void;
    remove(key: string): void;
}
declare class MemoryStore implements LocalStore {
    private map;
    get(key: string): string | null;
    set(key: string, value: string): void;
    remove(key: string): void;
}
declare class WebStorageStore implements LocalStore {
    private storage;
    constructor(storage: Storage);
    get(key: string): string | null;
    set(key: string, value: string): void;
    remove(key: string): void;
}
declare function createLocalStore(preferred?: LocalStore): LocalStore;

interface SessionState {
    reconnectToken?: string;
    tokenExpiresAt?: number;
    snapshot?: {
        ts: number;
        state: unknown;
    };
    outbox: QueueEntry[];
    lastAckedSeq: number;
    nextSeq: number;
}
declare function sessionKey(appId: string, roomCode: string, playerId: string): string;
declare class SessionStore {
    private store;
    private key;
    constructor(store: LocalStore, key: string);
    load(): SessionState | null;
    save(patch: Partial<SessionState>): void;
    clear(): void;
}

type RoomMessageEvent = {
    from: string;
    channel: Channel;
    data: unknown;
};
type PresenceEvent = {
    playerId: string;
    players: string[];
};
type FrameEvent = {
    interpolated: Record<string, unknown>;
    ts: number;
};
type PredictedEvent = {
    state: unknown;
    ts: number;
    drift: number;
};
type PredictOpts = {
    path: string;
    type: CorrectionType;
    correctionMs?: number;
    /** Drift magnitude above which the correction snaps instead of easing —
     *  large mispredictions (teleports, server resets) jump straight to the
     *  authoritative value rather than sliding across the world. In the same
     *  units as the predicted value (Euclidean norm for vectors). Default:
     *  Infinity (always ease). */
    snapThreshold?: number;
};
interface RoomEvents {
    message: (e: RoomMessageEvent) => void;
    join: (e: PresenceEvent) => void;
    leave: (e: PresenceEvent) => void;
    frame: (e: FrameEvent) => void;
    predicted: (e: PredictedEvent) => void;
    /** The socket dropped abnormally. `willRetry` is true while the Room is
     *  reconnecting with backoff, false once it has exhausted MAX_RETRIES. */
    disconnect: (e: {
        willRetry: boolean;
    }) => void;
    /** A reconnect succeeded; the server will re-send a snapshot to resync. */
    reconnect: () => void;
    /** A streamed NPC line delta (from a handler `say({ stream: true })`). Append
     *  `delta` to the line identified by `requestId` to show the NPC "typing". */
    npcChunk: (e: {
        requestId: string;
        npcId: string;
        delta: string;
    }) => void;
}
interface SendOptions {
    channel?: Channel;
    clientTs?: number;
}
declare class Room {
    private _playerId;
    private transport;
    /** Re-establishes a transport for the same room (fresh token, optional
     *  resume token). Null when the Room was created without reconnect support. */
    private reconnectFn;
    /** Durable session cache (outbox + last snapshot + resume token). Null
     *  disables persistence; the server snapshot stays authoritative either way. */
    private session;
    private listeners;
    /** Latest server-issued resume token (refreshed each (re)connect); presented
     *  on reconnect to resume the same slot within the grace window. */
    private resumeToken;
    /** Set when the app calls leave(): suppresses reconnect on the ensuing close. */
    private intentionalLeave;
    private reconnecting;
    currentState: unknown;
    private snapshotSink;
    private buffer;
    private clock;
    private interpolators;
    private frameTimer;
    private adaptive;
    private predictor;
    private nextSeq;
    private lastAckedSeq;
    private lastDrift;
    private predictedTracks;
    correctedState: Record<string, unknown>;
    /** Unacked predicted inputs, replayed after a reconnect and persisted via
     *  `session` so a page reload can resume without losing them. */
    private outbox;
    constructor(_playerId: string, transport: Transport, 
    /** Re-establishes a transport for the same room (fresh token, optional
     *  resume token). Null when the Room was created without reconnect support. */
    reconnectFn?: ((resumeToken: string | null) => Promise<Transport>) | null, 
    /** Durable session cache (outbox + last snapshot + resume token). Null
     *  disables persistence; the server snapshot stays authoritative either way. */
    session?: SessionStore | null);
    /** Internal: register a sink that receives every applied (ts, state). */
    _onSnapshot(sink: (ts: number, state: unknown) => void): void;
    /** Prune the outbox up to the server's ack and persist the authoritative
     *  snapshot + outbox. Called from both state-snapshot and state-patch. */
    private onAck;
    private persistSession;
    /** (Re)bind message + close handlers to the current transport. Called on
     *  construction and after each successful reconnect (the transport is swapped). */
    private wireTransport;
    /** An abnormal drop triggers a backoff reconnect; an intentional/clean close
     *  (leave()) stays closed. */
    private handleClose;
    /**
     * Reconnect with exponential backoff + jitter (anti-thundering-herd on a
     * server restart). Re-establishes the transport for the same room, presenting
     * the latest resume token so the server can restore the slot within its grace
     * window. The server re-sends a snapshot on attach, which resyncs prediction.
     */
    private reconnectLoop;
    on<K extends keyof RoomEvents>(type: K, handler: RoomEvents[K]): void;
    send(data: unknown, opts?: SendOptions): void;
    leave(): void;
    attachHandler<S, M = unknown>(room: RoomDefinition<S, M>): void;
    get predictedState(): unknown;
    sendPredicted(input: unknown, opts?: SendOptions): void;
    predict(opts: PredictOpts): void;
    interpolate(opts: InterpolateOpts): void;
    /**
     * Sample the interpolated value at a single path at an arbitrary past
     * server timestamp — the client-side analogue of the server's
     * `ctx.rewindTo`. Reuses the same SnapshotBuffer + lerp + wildcard path
     * resolver the live frame loop uses, but is a pure read: it does not touch
     * the frame loop or any prediction/correction state.
     *
     * `atServerTs` is in the server time domain (same as snapshot `ts`); convert
     * a client wall-clock time with `clientTs - serverClockOffset`. Returns the
     * interpolated leaf value for a plain path, a `Record<string, unknown>`
     * keyed by resolved path for a `*` wildcard, or `null` when `atServerTs`
     * falls outside the buffer's retained horizon.
     */
    sampleAt(path: string, type: InterpType, atServerTs: number): SampleResult;
    /**
     * Bind a {@link Sampler} to a fixed past server timestamp so callers can
     * read several paths at one frozen time ergonomically (e.g. hit detection
     * across multiple entities at a shot's server time). Thin wrapper over the
     * same buffer lookup + lerp as {@link sampleAt}.
     */
    rewindTo(atServerTs: number): Sampler;
    /** Current median client→server clock offset (clientNow − serverTs). */
    get serverClockOffset(): number;
    /**
     * Adaptive smoothing: when enabled, the interpolation render delay grows
     * with measured connection jitter so a bursty link buffers more (fewer
     * gaps) and a steady link stays responsive. Effective extra delay =
     * clamp(gain * ServerClock.jitter, 0, maxExtraMs), added on top of each
     * interpolator's base renderDelay. Defaults: gain 1.5, maxExtraMs 200.
     */
    setAdaptiveSmoothing(opts: {
        enabled: boolean;
        gain?: number;
        maxExtraMs?: number;
    }): void;
    /** Current adaptive extra delay (ms) given the live jitter estimate. */
    adaptiveExtraDelay(): number;
    tickFrame(now?: number): void;
    startFrameLoop(intervalMs?: number): void;
    stopFrameLoop(): void;
    private dispatch;
}

declare class ProfileClient {
    private apiUrl;
    private tokenGetter;
    constructor(apiUrl: string, tokenGetter: () => string);
    me(): Promise<Profile>;
}

declare class LeaderboardClient {
    private apiUrl;
    private name;
    private tokenGetter;
    constructor(apiUrl: string, name: string, tokenGetter: () => string);
    top(n?: number, period?: string): Promise<LeaderboardEntry[]>;
    around(k?: number, period?: string): Promise<LeaderboardEntry[]>;
}

declare class SaveClient {
    private apiUrl;
    private tokenGetter;
    constructor(apiUrl: string, tokenGetter: () => string);
    slots(): Promise<string[]>;
    get<T = unknown>(slot: string): Promise<T | null>;
}

interface AssetMeta {
    path: string;
    hash: string;
    size: number;
    contentType: string;
    visibility: 'public' | 'private';
}
/**
 * Browser SDK asset client (`plot.assets`), mirroring the handler `ctx.assets`.
 * `list()` fetches the manifest once and caches it; `url()` then builds public
 * immutable URLs offline (no per-call network). `signedUrl()` round-trips to the
 * server so private URLs work regardless of backend/sign mode.
 */
declare class AssetClient {
    private apiUrl;
    private tokenGetter;
    /** CDN/proxy base for this app, delivered by /v1/connect. */
    private baseUrlGetter;
    private cache;
    constructor(apiUrl: string, tokenGetter: () => string, 
    /** CDN/proxy base for this app, delivered by /v1/connect. */
    baseUrlGetter: () => string);
    private auth;
    /** Fetch + cache the manifest. Called lazily by list()/ready(). */
    refresh(): Promise<void>;
    /** Ensure the manifest is cached (so url() can resolve offline). */
    ready(): Promise<void>;
    list(prefix?: string): Promise<AssetMeta[]>;
    /** Public immutable URL, built offline from the cached manifest. Throws if the
     *  manifest hasn't been loaded, or the path is unknown/private. */
    url(path: string): string;
    signedUrl(path: string, opts?: {
        ttl?: number;
    }): Promise<string>;
}

type Stored = {
    sessionToken: string;
    playerId: string;
    kind: 'anonymous' | 'registered';
    methods: string[];
};
declare class PlayerSessionStore {
    private store;
    private appKey;
    constructor(store: LocalStore, appKey: string);
    private key;
    load(): Stored | null;
    save(s: Stored): void;
    clear(): void;
}
declare class AuthClient {
    private apiUrl;
    private appKey;
    private appId;
    private store;
    private onChange?;
    constructor(apiUrl: string, appKey: string, appId: string, store: PlayerSessionStore, onChange?: ((id: PlayerIdentity | null) => void) | undefined);
    current(): PlayerIdentity | null;
    isAuthenticated(): boolean;
    getSessionToken(): string | null;
    anonymous(): Promise<PlayerIdentity>;
    logout(): Promise<void>;
    /** Exchange the durable session for a short-lived connect assertion. Returns null when not signed in. */
    mintIdentityToken(): Promise<string | null>;
    register(opts: {
        email: string;
        password: string;
        turnstileToken?: string;
    }): Promise<PlayerIdentity>;
    login(opts: {
        email: string;
        password: string;
    }): Promise<PlayerIdentity>;
    /** Upgrade the current (anonymous) session by attaching a password. The durable
     *  session token is preserved; the account becomes 'registered'. */
    link(opts: {
        email: string;
        password: string;
    }): Promise<PlayerIdentity>;
    /** URL to send the browser to for Discord OAuth. On return, the callback appends
     *  `#session=...&playerId=...` (or `#error=...`) — pass that to completeFromRedirect. */
    discordAuthUrl(redirect: string): string;
    /** Parse the `#session=...&playerId=...` fragment the OAuth callback appended and
     *  store it. Returns null (no throw) when the fragment carries an error instead. */
    completeFromRedirect(hash: string): PlayerIdentity | null;
    /** Internal: persist a session response and notify. (register/login/link in Phase 3 reuse this.) */
    persist(r: PlayerSessionResponse, methods: string[]): PlayerIdentity;
}

/** Client access to the managed per-player key/value store. Reads work for the
 *  authenticated player; writes only succeed on keys the app has marked
 *  client-writable (otherwise the server returns 403). */
declare class PlayerDataClient {
    private apiUrl;
    private tokenGetter;
    constructor(apiUrl: string, tokenGetter: () => string);
    private h;
    get<T = unknown>(key: string): Promise<T | null>;
    getAll(): Promise<Record<string, unknown>>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
}

/**
 * Managed netcode layer.
 *
 * `Plot.play()` collapses the ~10 manual calls needed for good client netcode
 * (join → attachHandler → predict → interpolate → frame loop → reconnection →
 * sendPredicted → render → cleanup) into one declarative call with best-practice
 * defaults on by default. A developer declares which state paths are *local*
 * (predicted + corrected) and which are *remote* (snapshot-interpolated), and
 * supplies an `onFrame` renderer; everything else is wired automatically.
 *
 * This is purely additive — it is built on the public {@link Room} API, and
 * `Game.room` exposes that Room as an escape hatch.
 */
/** One predicted/interpolated state path. `{me}` resolves to the local player
 *  id; `*` matches all ids at that level (e.g. `players.{me}`, `players.*`). */
interface PathDecl {
    path: string;
    type: InterpType;
    /** Local paths only: error-correction window (ms). Default 100. */
    correctionMs?: number;
    /** Local paths only: drift magnitude above which the correction snaps to
     *  the authoritative value instead of easing. Default: always ease. */
    snapThreshold?: number;
    /** Remote paths only: snapshot render delay (ms). Default 100. */
    renderDelay?: number;
    /** Remote paths only: when a snapshot is late, project forward with the last
     *  velocity up to this many ms instead of freezing. Default 0 (hold). */
    extrapolateMs?: number;
}
/** Resolved per-frame view handed to `onFrame`, assembled from the Room. */
interface FrameView<S> {
    /** Authoritative server state (latest applied snapshot). */
    state: S;
    /** Server timestamp this frame renders at. */
    ts: number;
    /** Local player id (the value `{me}` resolves to). */
    me: string;
    /** Corrected (predicted + reconciled) local values, keyed by resolved path. */
    local: Record<string, unknown>;
    /** Interpolated remote values, keyed by resolved leaf path; the local id is excluded. */
    remote: Record<string, unknown>;
    /** Current presence roster (player ids). */
    players: string[];
}
interface PlayOptions<S, M, I = M> {
    /** Room code to join (implies `mode: 'code'` when `mode` is unset). */
    room?: string;
    mode?: MatchMode;
    maxPlayers?: number;
    attrs?: Record<string, string | number>;
    rank?: number;
    handler: RoomDefinition<S, M>;
    /** Local paths — predicted on input and reconciled to the server. */
    predict?: PathDecl[];
    /** Remote paths — snapshot-interpolated for smooth rendering. */
    interpolate?: PathDecl[];
    onFrame?: (view: FrameView<S>) => void;
    /** Frame-loop interval in ms. Default 16 (~60fps). */
    frameMs?: number;
    correctionMs?: number;
    renderDelayMs?: number;
    /** Grow interpolation delay with measured jitter. Default true. */
    adaptiveSmoothing?: boolean;
    onConnected?: (game: Game<S, I>) => void;
    onDisconnect?: (e: {
        willRetry: boolean;
    }) => void;
    onReconnect?: () => void;
    onPlayerJoin?: (playerId: string) => void;
    onPlayerLeave?: (playerId: string) => void;
}
/** Handle returned by `Plot.play()`. */
interface Game<S, I> {
    /** Send a predicted input (wraps `Room.sendPredicted`). */
    input(data: I, opts?: SendOptions): void;
    /** Send a raw, non-predicted message (wraps `Room.send`). */
    send(data: unknown, opts?: SendOptions): void;
    /** Latest authoritative state. */
    readonly state: S;
    /** Local player id. */
    readonly me: string;
    /** Escape hatch to the low-level Room. */
    readonly room: Room;
    /** Stop the frame loop and leave the room. */
    leave(): void;
}

interface PlotOptions {
    appKey: string;
    /** Stable anonymous player id. Optional when `playerToken` is supplied — the
     *  server then trusts the token's `sub` claim as the player id. */
    playerId?: string;
    /** A developer-issued player JWT (HS256, signed with the app's JWT secret,
     *  `sub` = your player id). When present, the server verifies it and uses its
     *  `sub` as the authoritative player id — the way to tie Plot identity to
     *  your own accounts so players can't impersonate one another. */
    playerToken?: string;
    apiUrl?: string;
    /** App id for multi-tenant routing — sent as the `X-Plot-App` header so the
     *  server resolves THIS app (not its default APP_ID) and verifies `appKey`
     *  against it. Required when an account hosts more than one app. */
    appId?: string;
    /** Backing store for durable session resume (outbox + last snapshot).
     *  Defaults to localStorage when available, in-memory otherwise. */
    store?: LocalStore;
}
interface JoinOptions {
    mode?: MatchMode;
    roomCode?: string;
    maxPlayers?: number;
    attrs?: Record<string, string | number>;
    rank?: number;
    /** Restore a cached session (last snapshot + unacked outbox) for this
     *  app/room/player and keep persisting it. Default true. */
    resume?: boolean;
}
declare class Plot {
    private options;
    private currentToken;
    private assetBaseUrl;
    profile: ProfileClient;
    save: SaveClient;
    leaderboard: (name: string) => LeaderboardClient;
    assets: AssetClient;
    auth: AuthClient;
    playerData: PlayerDataClient;
    constructor(options: PlotOptions);
    /** The /v1/connect request body. Includes the developer JWT as `token` when a
     *  `playerToken` is configured (the server derives the player id from it). */
    private connectBody;
    /** Resolve the managed identity for a /v1/connect: mint a short-lived assertion
     *  from the durable auth session when signed in. Empty when there is no session
     *  (the legacy playerId/playerToken path then applies). */
    private resolveIdentity;
    /** Player id for keying local session storage. Falls back to the token when
     *  no explicit playerId is set (keeps a stable-per-token key). */
    private get playerKey();
    private getToken;
    /** Headers for /v1/connect: JSON + the multi-tenant X-Plot-App routing header
     *  when an appId is configured. */
    private connectHeaders;
    private wirePersistence;
    connect(): Promise<void>;
    join(opts: JoinOptions): Promise<Room>;
    /**
     * Managed entry point: join a room and wire prediction, interpolation,
     * reconnection, and the frame loop with best-practice defaults — so a game
     * only declares its local/remote state paths and an `onFrame` renderer. See
     * {@link PlayOptions}. Returns a {@link Game} handle (`input`, `send`,
     * `state`, `leave`, and `room` as the low-level escape hatch).
     */
    play<S, M, I = M>(opts: PlayOptions<S, M, I>): Promise<Game<S, I>>;
}

type Vec2 = {
    x: number;
    y: number;
};

type Vec3 = {
    x: number;
    y: number;
    z: number;
};

type Quat = {
    x: number;
    y: number;
    z: number;
    w: number;
};

export { AssetClient, type AssetMeta, AuthClient, type FrameEvent, type FrameView, type Game, type InterpType, type InterpolateOpts, type LocalStore, MemoryStore, type PathDecl, type PlayOptions, PlayerDataClient, PlayerSessionStore, Plot, type PredictOpts, type PredictedEvent, type Quat, Room, type SendOptions, type SessionState, SessionStore, type Vec2, type Vec3, WebStorageStore, createLocalStore, sessionKey };
