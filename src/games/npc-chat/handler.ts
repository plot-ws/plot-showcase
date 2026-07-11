/**
 * Authoritative room handler for "The Prancing Pony" — the AI NPC showcase.
 *
 * Players chat; Bram the tavern keeper answers via a server-side LLM. The whole
 * AI flow lives on the server (`ctx.ai.npc().say()` → the room runs inference →
 * `onAiResult`); the client just sends a `say` message and renders the reply.
 *
 * Cost shape: a low tickRate (5 Hz) drives the platform's rules-based Filler AI
 * so a few "regulars" drift in and chatter ambiently alongside Bram, making the
 * tavern feel lived-in even with one traveller present. Filler is ZERO-token
 * (rules-based presence bots run on the room's in-memory tick — no LLM, no
 * ai_usage, no durable alarm/storage writes; see packages/server/src/ai/filler.ts).
 * The only billed cost is still Bram's LLM replies (one "AI message" each);
 * per-player rate limits, the monthly cap, and moderation are enforced
 * server-side. The idle-input watchdog stops the tick (and clears the bots) a
 * few minutes after the last real message, so an empty tavern costs nothing.
 */
import { defineRoom } from '@plot/handler';

/** The single client→server message: a line the player says to the room. */
type ChatMsg = { kind: 'say'; text: string };

/** Nothing is simulated, so the shared state is just the recent transcript
 *  (handy for a late joiner to see context; capped so it never grows). */
interface TavernState {
  log: { who: string; text: string }[];
}

const MAX_LOG = 40;
const NPC = 'bram';

/** In-character fallback lines per server error code, so a rate-limit or a
 *  blocked reply still reads as Bram rather than a raw error. */
function fallback(error: string): string {
  switch (error) {
    case 'rate_limited': return '*Bram keeps wiping the same tankard* — one at a time, friend.';
    case 'quota_exceeded': return '*Bram yawns* — the Pony’s heard enough tales for today. Come back tomorrow.';
    case 'blocked': return '*Bram frowns* — I’ll not have that talk under my roof.';
    case 'disabled': return '*Bram is oddly silent tonight.*';
    default: return '*Bram stares into the fire, lost in thought.*';
  }
}

export const handler = defineRoom<TavernState, ChatMsg>({
  initialState: { log: [] },
  channels: {
    // Chat is reliable + ordered; nothing is high-frequency here.
    event: { reliable: true, ordered: true, rateLimit: { perPlayer: 4, perSeconds: 10 } },
  },
  // A gentle tick so the platform's Filler AI "regulars" can drift in and chat
  // ambiently. There is no onTick handler — the room simulates nothing; the tick
  // only exists to let the server reconcile filler presence + ambient chatter.
  // 5 Hz is well under the starter tier's 20 Hz cap and keeps idle cost minimal
  // (the watchdog parks the tick after the last real message).
  tickRate: 5,

  onJoin(player, ctx) {
    ctx.sendTo(player.id, 'event', {
      kind: 'npc',
      npc: 'Bram',
      text: 'Welcome to the Prancing Pony, traveller. Pull up a stool — what brings you to Bree?',
    });
  },

  async onMessage(player, msg, ctx) {
    if (msg?.kind !== 'say' || typeof msg.text !== 'string') return;
    const text = msg.text.trim().slice(0, 400);
    if (!text) return;

    // Echo the player's line to everyone in the room, then ask Bram. The reply
    // streams back as `npcChunk` deltas and finishes in onAiResult.
    ctx.state.log.push({ who: player.id, text });
    if (ctx.state.log.length > MAX_LOG) ctx.state.log.shift();
    ctx.broadcast('event', { kind: 'player', from: player.id, text });
    ctx.sendTo(player.id, 'event', { kind: 'thinking' });

    // conversationKey = player id → each traveller has their own thread with Bram.
    await ctx.ai.npc(NPC).say({ from: player.id, text, conversationKey: player.id, stream: true });
  },

  onAiResult(result, ctx) {
    const text = result.error ? fallback(result.error) : result.text;
    ctx.state.log.push({ who: 'Bram', text });
    if (ctx.state.log.length > MAX_LOG) ctx.state.log.shift();
    // Final line to the traveller who spoke (streaming deltas already arrived
    // via npcChunk; this is the authoritative complete line + end marker).
    ctx.sendTo(result.from, 'event', { kind: 'npc', npc: 'Bram', text, done: true, requestId: result.requestId });
  },
});

export default handler;
