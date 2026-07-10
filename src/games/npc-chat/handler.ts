/**
 * Authoritative room handler for "The Prancing Pony" — the AI NPC showcase.
 *
 * Players chat; Bram the tavern keeper answers via a server-side LLM. The whole
 * AI flow lives on the server (`ctx.ai.npc().say()` → the room runs inference →
 * `onAiResult`); the client just sends a `say` message and renders the reply.
 *
 * Cost shape: tickRate 0 — this is a chat room, not a simulation, so there is NO
 * game loop. The room only wakes on a player message and hibernates between
 * them (zero idle cost). Each reply is one billed "AI message"; per-player rate
 * limits, the app's monthly cap, and moderation are enforced server-side.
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
  tickRate: 0,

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
