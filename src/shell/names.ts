/**
 * Friendly, deterministic display names for player ids.
 *
 * Every client derives the *same* name from the same id with no server
 * round-trip, so all players agree on who is who and a name stays stable for
 * the whole session. This replaces the raw id prefix that otherwise labels
 * blobs and leaderboard rows (e.g. `5e78`) with something readable like
 * `Brave Otter`.
 */

const ADJECTIVES = [
  'Brave', 'Swift', 'Sneaky', 'Mighty', 'Tiny', 'Lucky', 'Jolly', 'Wily',
  'Bold', 'Fuzzy', 'Nimble', 'Grumpy', 'Sleepy', 'Zippy', 'Cosmic', 'Funky',
  'Spicy', 'Mellow', 'Snappy', 'Plucky', 'Witty', 'Dizzy', 'Cheeky', 'Glossy',
  'Rowdy', 'Quirky', 'Breezy', 'Frosty', 'Gentle', 'Feisty', 'Dapper', 'Wobbly',
];

const ANIMALS = [
  'Otter', 'Falcon', 'Yak', 'Newt', 'Moth', 'Crab', 'Lynx', 'Koala',
  'Gecko', 'Panda', 'Heron', 'Bison', 'Toad', 'Wren', 'Seal', 'Fox',
  'Mole', 'Stork', 'Vole', 'Ibex', 'Quokka', 'Tapir', 'Marmot', 'Puffin',
  'Wombat', 'Badger', 'Raven', 'Shrew', 'Llama', 'Civet', 'Dingo', 'Lemur',
];

/** Deterministic 32-bit FNV-1a hash of a string. */
function hash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A stable, friendly two-word name for a player id (e.g. `Swift Lynx`).
 * 32×32 = 1024 combinations — ample for the handful of players in a room.
 */
export function nameFor(id: string): string {
  const h = hash(id);
  const adjective = ADJECTIVES[h % ADJECTIVES.length];
  const animal = ANIMALS[Math.floor(h / ADJECTIVES.length) % ANIMALS.length];
  return `${adjective} ${animal}`;
}
