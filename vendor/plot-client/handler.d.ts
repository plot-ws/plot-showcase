import { Channel, Profile, PeriodOverride, LeaderboardEntry } from '@plot/protocol';

/**
 * Read-only view of the world at a past timestamp.
 *
 * Returned to a handler's `ctx.rewindTo` callback. Side-effect APIs
 * (broadcast, sendTo, kick, persistence, timers) are intentionally
 * absent — observing the past must not produce side effects. The
 * handler's `cb` returns a verdict; the handler then applies
 * consequences against the live `ctx.state` after the rewind closes.
 */
interface RewoundContext<S> {
    readonly state: S;
    readonly players: readonly Player[];
}

type Player = {
    id: string;
    joinedAt: number;
};
interface ProfileApi {
    get(playerId: string): Promise<Profile | null>;
    update(playerId: string, patch: Partial<Profile>): Promise<Profile>;
}
interface LeaderboardHandle {
    submit(playerId: string, score: number, period?: PeriodOverride): Promise<void>;
    top(n: number, period?: PeriodOverride): Promise<LeaderboardEntry[]>;
    around(playerId: string, k: number, period?: PeriodOverride): Promise<LeaderboardEntry[]>;
}
interface SaveApi {
    get(playerId: string, slot: string): Promise<unknown | null>;
    put(playerId: string, slot: string, value: unknown): Promise<void>;
    delete(playerId: string, slot: string): Promise<void>;
    list(playerId: string): Promise<string[]>;
}
interface ReplayApi {
    enabled(): boolean;
    append(event: {
        kind: string;
        data: unknown;
    }): void;
}
interface AssetMeta {
    path: string;
    hash: string;
    size: number;
    contentType: string;
    visibility: 'public' | 'private';
}
interface AssetsApi {
    /** Public, immutable content-hash CDN URL. Synchronous, offline (built from
     *  the seeded manifest). Throws if the path is unknown or private (use
     *  `signedUrl`). */
    url(path: string): string;
    /** Short-lived signed URL for a private asset (ttl seconds, clamped to an app
     *  ceiling). Resolves via local HMAC for managed/proxy apps. */
    signedUrl(path: string, opts?: {
        ttl?: number;
    }): Promise<string>;
    /** Manifest read from the seeded map — no I/O. */
    list(prefix?: string): Promise<AssetMeta[]>;
}
/** The completion of an NPC line requested via `ctx.ai.npc(id).say()`. Delivered
 *  later via the room's `onAiResult(result, ctx)` — never returned inline. */
interface AiResult {
    requestId: string;
    npcId: string;
    from: string;
    /** The generated line, or '' when `error` is set. */
    text: string;
    usage?: {
        inputTokens: number;
        outputTokens: number;
        cached: boolean;
    };
    /** `timeout` = the request was in flight when the room was evicted and could
     *  not complete; the reaper delivered this so your handler never hangs.
     *  `blocked` = the generated line failed the (opt-in) moderation filter. */
    error?: 'rate_limited' | 'quota_exceeded' | 'disabled' | 'model_error' | 'timeout' | 'blocked';
    /** Tool calls the NPC requested (when `say({ tools })` was used). Present
     *  instead of `text` when the model chose to call a tool. */
    toolCalls?: AiToolCall[];
}
/** A function/tool the NPC decided to invoke. Your `onAiResult` executes it and
 *  may continue the exchange with another `say()`. */
interface AiToolCall {
    /** The tool name (matches one you passed in `say({ tools })`). */
    name: string;
    /** Arguments the model produced, parsed from its JSON. */
    arguments: Record<string, unknown>;
}
/** A tool the NPC may call, declared per `say()`. The model is told the name,
 *  description, and JSON-schema parameters; if it calls the tool, the call
 *  arrives on `onAiResult.toolCalls` for your handler to execute. */
interface AiToolDef {
    name: string;
    description: string;
    /** JSON Schema for the arguments object (as Workers AI expects). */
    parameters: Record<string, unknown>;
}
interface NpcHandle {
    /** Request one in-character NPC line. Records an intent and resolves with a
     *  requestId — it does NOT return the line; the completion arrives later via
     *  `onAiResult` (matching requestId). maxTokens is clamped server-side.
     *
     *  - `stream: true` streams the line to the room's players as it generates
     *    (an `ai-chunk` message per delta); the final `onAiResult` still fires.
     *  - `tools` lets the NPC call your game functions — a chosen call arrives on
     *    `onAiResult.toolCalls` instead of `text`. */
    say(input: {
        from: string;
        text: string;
        conversationKey?: string;
        maxTokens?: number;
        stream?: boolean;
        tools?: AiToolDef[];
    }): Promise<{
        requestId: string;
    }>;
    /** Reset short-term memory for a conversation (default key = the player id). */
    forget(conversationKey?: string): Promise<void>;
}
interface AiApi {
    npc(id: string): NpcHandle;
}
interface AccountsApi {
    /** The player's managed account, or null when identity is off / unknown. */
    get(playerId: string): Promise<{
        playerId: string;
        kind: 'anonymous' | 'registered';
        status: 'active' | 'banned';
        methods: string[];
    } | null>;
    /** Server-authoritative per-player key/value store (durable, anti-cheat). */
    data(playerId: string): {
        get<T = unknown>(key: string): Promise<T | null>;
        getAll(): Promise<Record<string, unknown>>;
        set(key: string, value: unknown): Promise<void>;
        delete(key: string): Promise<void>;
    };
    /** Ban a player: flips account status and revokes their sessions. */
    ban(playerId: string, reason?: string): Promise<void>;
}
interface HandlerContext<S> {
    state: S;
    roomCode: string;
    appId: string;
    region: string;
    players: Player[];
    firstPlayer: Player | undefined;
    broadcast<T = unknown>(channel: Channel, data: T): void;
    sendTo<T = unknown>(playerId: string, channel: Channel, data: T): void;
    kick(playerId: string, reason?: string): void;
    log(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
    setTimeout(cb: () => void, ms: number): number;
    clearTimeout(id: number): void;
    /**
     * Schedule a durable timer. Returns an id you can pass to
     * `cancelTimer`. When `delayMs` elapses the room's `onTimer(payload,
     * ctx)` fires (backed by a Durable Object alarm). Unlike `setTimeout`,
     * the payload is serialized and survives across RPCs.
     */
    scheduleTimer(payload: unknown, delayMs: number): string;
    /** Cancel a timer previously returned by `scheduleTimer`. */
    cancelTimer(id: string): void;
    profile: ProfileApi;
    leaderboard: (name: string) => LeaderboardHandle;
    save: SaveApi;
    replay: ReplayApi;
    assets: AssetsApi;
    ai: AiApi;
    /** Managed player accounts: identity, server-authoritative per-player data, and ban.
     *  (Distinct from `players`, which is the live in-room roster.) */
    accounts: AccountsApi;
    /**
     * Run `cb` against the world state at `targetTs` (clamped to the
     * server's 500ms rewind horizon). Use this to validate hits or other
     * latency-sensitive interactions against the world the shooter
     * actually saw. The cb is synchronous and gets a read-only
     * RewoundContext; apply consequences against this (live) ctx after.
     */
    rewindTo<T>(targetTs: number, cb: (past: RewoundContext<S>) => T): Promise<T>;
}

declare class HandlerReject extends Error {
    code: string;
    constructor(code: string, message: string);
}

type PersistenceOp = 'read' | 'write';
type PersistenceStore = 'd1' | 'r2' | 'kv';
declare class PersistenceError extends Error {
    op: PersistenceOp;
    store: PersistenceStore;
    constructor(op: PersistenceOp, store: PersistenceStore, message: string);
}

type ChannelConfig = {
    reliable: boolean;
    ordered: boolean;
    rateLimit?: {
        perPlayer: number;
        perSeconds: number;
    };
};
type ChannelsConfig = Partial<Record<Channel, ChannelConfig>>;
interface RoomDefinition<S, M = unknown> {
    initialState: S;
    channels?: ChannelsConfig;
    tickRate?: 0 | 1 | 5 | 10 | 20 | 30;
    onCreate?: (ctx: HandlerContext<S>) => void | Promise<void>;
    onJoin?: (player: Player, ctx: HandlerContext<S>) => void | Promise<void>;
    onMessage?: (player: Player, msg: M, ctx: HandlerContext<S>) => void | Promise<void>;
    onTick?: (ctx: HandlerContext<S>) => void | Promise<void>;
    onLeave?: (player: Player, ctx: HandlerContext<S>) => void | Promise<void>;
    /**
     * Fired when a timer scheduled via `ctx.scheduleTimer(payload, delayMs)`
     * comes due. Backed by a Durable Object alarm, so it survives across
     * RPCs (unlike a `ctx.setTimeout` closure, which cannot cross the
     * Workers-for-Platforms isolate boundary).
     */
    onTimer?: (payload: unknown, ctx: HandlerContext<S>) => void | Promise<void>;
    /**
     * Fired when an NPC completion requested via `ctx.ai.npc(id).say()` is ready.
     * Delivered as a fresh RPC (like onTimer) — the originating say() call returned
     * a requestId long before the model finished. `result.requestId` matches.
     */
    onAiResult?: (result: AiResult, ctx: HandlerContext<S>) => void | Promise<void>;
}
declare function defineRoom<S, M = unknown>(def: RoomDefinition<S, M>): RoomDefinition<S, M>;

export { type AiApi, type AiResult, type AssetMeta, type AssetsApi, type ChannelConfig, type ChannelsConfig, type HandlerContext, HandlerReject, type LeaderboardHandle, type NpcHandle, PersistenceError, type Player, type ProfileApi, type ReplayApi, type RewoundContext, type RoomDefinition, type SaveApi, defineRoom };
