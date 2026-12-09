/**
 * Pure rules for [Grainserver] Token Numbering: no Foundry globals, so they run under `node --test`.
 */
export const MODULE_ID = "grainserver-token-numbering";

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * May the module put a number on this token's name? Only while the name is still the creature's own name, or the
 * creature's name with a number after it (so a token the GM renamed by hand keeps its name).
 * @param {string} name   The token's current name.
 * @param {string} base   The creature's name (its prototype token name).
 */
export function isRenameable(name, base) {
  name = String(name ?? "").trim();
  base = String(base ?? "").trim();
  if ( !base ) return false;
  if ( name === base ) return true;
  return new RegExp(`^${escapeRe(base)} \\d+$`).test(name);
}

/** "Hyena" + 3 -> "Hyena 3". */
export const numberedName = (base, n) => `${String(base).trim()} ${n}`;

/**
 * @typedef {object} TokenInfo
 * @property {string} id
 * @property {string|null} actorId     The world actor the token comes from.
 * @property {boolean} linked          Linked tokens (player characters, named NPCs) are never numbered.
 * @property {number|null} number      The number it carries now (module flag), if any.
 * @property {string} name             The token's name.
 * @property {string} base             The creature's own name.
 * @property {number} [created]        Creation time, so the oldest token keeps a number when two share it.
 * @property {boolean} [fresh]          Just placed: loses a shared number to any token already on the scene.
 * @property {number} [order]           Position on the scene, the last tie-break.
 */

/**
 * Work out the numbers for every token on a scene.
 *  - Tokens are grouped by the actor they come from; linked tokens and tokens with no actor are left alone.
 *  - A creature with one token on the scene isn't numbered unless `always` is set (or it already has a number).
 *  - Numbers a token already has are kept. A just-placed token that carries a number (a copy) always gets a new
 *    one, and when two older tokens share a number, the older one keeps it.
 *  - New tokens get the next number after the highest one this creature has had on the scene (`high`, kept even
 *    when those tokens are deleted), so a number is never reused while the creature still has numbered tokens
 *    there, and numbers count up in the order the tokens were placed. When none of its numbered tokens are left,
 *    counting starts again at 1.
 *  - The name changes only when the number does, and only if the name is still the creature's own name
 *    (with or without a number).
 * @param {TokenInfo[]} tokens
 * @param {{always?: boolean, high?: Record<string, number>}} [options]
 *   high: the highest number each actor has had on the scene so far.
 * @returns {{id: string, number: number, name?: string}[] & {high: Record<string, number>}}
 *   The tokens to update; `.high` is the new high-water mark of every actor that changed.
 */
export function planNumbers(tokens, { always = false, high = {} } = {}) {
  const groups = new Map();
  for ( const t of tokens ) {
    if ( t.linked || !t.actorId ) continue;
    if ( !groups.has(t.actorId) ) groups.set(t.actorId, []);
    groups.get(t.actorId).push(t);
  }
  const updates = [];
  const newHigh = {};
  Object.defineProperty(updates, "high", { value: newHigh }); // non-enumerable: the list stays a plain list
  for ( const [actorId, group] of groups ) {
    const hasNumber = t => Number.isInteger(t.number) && (t.number > 0);
    if ( (group.length < 2) && !always && !group.some(hasNumber) ) continue;
    const order = [...group].sort((a, b) => ((a.fresh ? 1 : 0) - (b.fresh ? 1 : 0))
      || ((a.created ?? 0) - (b.created ?? 0)) || ((a.order ?? 0) - (b.order ?? 0)) || String(a.id).localeCompare(b.id));
    const taken = new Set();
    const need = [];
    for ( const t of order ) {
      // A just-placed token that already carries a number is a copy: it always gets a new one.
      if ( hasNumber(t) && !t.fresh && !taken.has(t.number) ) taken.add(t.number);
      else need.push(t);
    }
    let next = taken.size ? Math.max(...taken, Number(high[actorId]) || 0) : 0;
    for ( const t of need ) {
      const number = ++next;
      const update = { id: t.id, number };
      if ( isRenameable(t.name, t.base) ) update.name = numberedName(t.base, number);
      updates.push(update);
    }
    if ( need.length ) newHigh[actorId] = next;
  }
  return updates;
}

/**
 * Should the module roll hit points for this new token?
 * @param {object} t
 * @param {string} t.mode            Module setting: "off", "silent" or "whisper".
 * @param {string} t.systemMode      dnd5e's own "autoRollNPCHP" setting ("no", "silent", "yes").
 * @param {boolean} t.isNPC
 * @param {boolean} t.linked
 * @param {boolean} t.minion         Minions keep their fixed hit points.
 * @param {string} [t.formula]       The creature's hit point formula.
 * @param {boolean} [t.copied]       The token arrived with its own hit points (copied and pasted).
 */
export function shouldRollHP({ mode, systemMode, isNPC, linked, minion, formula, copied }) {
  if ( !mode || (mode === "off") ) return false;
  if ( systemMode && (systemMode !== "no") ) return false; // dnd5e already rolled it.
  if ( !isNPC || linked || minion || copied ) return false;
  return !!String(formula ?? "").trim();
}

/**
 * Badge radius and font size for a token of this size on the canvas (pixels).
 * @param {number} w  Token width in pixels.
 * @param {number} h  Token height in pixels.
 * @param {number} scale  Setting multiplier (1 = normal).
 */
export function badgeSize(w, h, scale = 1) {
  const r = Math.max(9, Math.min(w, h) * 0.13) * scale;
  return { r, font: Math.round(r * 1.25) };
}
