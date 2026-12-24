/**
 * [Grainserver] Token Numbering
 *  - When a scene has two or more unlinked tokens of the same creature, they're named "<Name> 1", "<Name> 2"...
 *    and get a small number badge in the corner of the token.
 *  - Optionally rolls each new token's hit points from the creature's formula (minions keep their fixed HP).
 *
 * The number is a token flag: `flags.grainserver-token-numbering.number`. The scene remembers the highest number
 * each creature has had there (`flags.grainserver-token-numbering.high`), so numbers aren't reused. All numbering runs on the active GM's
 * client, one scene at a time, so tokens placed together (a paste, a group of tokens dropped at once) can't
 * end up with the same number.
 */
import { MODULE_ID, planNumbers, isRenameable, shouldRollHP, badgeSize } from "./rules.mjs";

const setting = key => game.settings.get(MODULE_ID, key);
const redrawAll = () => { for ( const t of canvas?.tokens?.placeables ?? [] ) drawBadge(t); };

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MODULE_ID, key, {
    name: `TOKNUM.Settings.${key}.Name`, hint: `TOKNUM.Settings.${key}.Hint`,
    scope: "world", config: true, ...data
  });
  reg("enabled", { type: Boolean, default: true });
  reg("always", { type: Boolean, default: false });
  reg("rollHP", {
    type: String, default: "off",
    choices: {
      off: "TOKNUM.Settings.rollHP.off",
      silent: "TOKNUM.Settings.rollHP.silent",
      whisper: "TOKNUM.Settings.rollHP.whisper"
    }
  });
  reg("playersSee", { type: Boolean, default: true, onChange: redrawAll });
  reg("showBadges", { scope: "client", type: Boolean, default: true, onChange: redrawAll });
  reg("badgeScale", {
    scope: "client", type: Number, default: 1, range: { min: 0.5, max: 2, step: 0.25 }, onChange: redrawAll
  });
});

Hooks.once("ready", () => {
  game.modules.get(MODULE_ID).api = {
    /** The number a token carries (Token or TokenDocument), or null. */
    numberOf,
    /** Number every creature on a scene that has two or more tokens (GM only). */
    renumber: scene => queue(scene ?? canvas.scene),
    planNumbers
  };
});

/** @returns {number|null} */
export function numberOf(token) {
  const n = (token?.document ?? token)?.getFlag?.(MODULE_ID, "number");
  return Number.isInteger(n) && (n > 0) ? n : null;
}

/* -------------------------------------------- */
/*  Numbering                                   */
/* -------------------------------------------- */

const queues = new Map();
const pendingRolls = new Map();

/** Is this actor a Flee, Mortals! minion? Asks [Grainserver] Minions when it's on, else uses the same test. */
function isMinion(actor) {
  const api = game.modules.get("grainserver-minions");
  if ( api?.active && api.api?.isMinion ) return api.api.isMinion(actor);
  if ( actor?.type !== "npc" ) return false;
  if ( /\bminion\b/i.test(actor.system?.details?.type?.subtype ?? "") ) return true;
  return actor.items.some(i => (i.type === "feat")
    && ((i.system?.identifier === "minion") || (i.name?.trim().toLowerCase() === "minion")));
}

/**
 * Queue a numbering pass for a scene (active GM only). Passes for the same scene run one after another.
 * @param {Scene} scene
 * @param {string[]} [newIds]  Tokens just created, which may need their hit points rolled.
 */
function queue(scene, newIds = []) {
  if ( !scene || !game.users.activeGM?.isSelf ) return;
  if ( !pendingRolls.has(scene.id) ) pendingRolls.set(scene.id, new Set());
  for ( const id of newIds ) pendingRolls.get(scene.id).add(id);
  const prev = queues.get(scene.id) ?? Promise.resolve();
  const next = prev.then(() => new Promise(r => setTimeout(r, 50)))
    .then(() => {
      const ids = pendingRolls.get(scene.id) ?? new Set();
      pendingRolls.delete(scene.id);
      return numberScene(scene, ids);
    })
    .catch(err => console.error(MODULE_ID, err))
    .finally(() => { if ( queues.get(scene.id) === next ) queues.delete(scene.id); });
  queues.set(scene.id, next);
  return next;
}

/** The creature's own name for a token: its actor's prototype token name. */
function baseName(doc) {
  const actor = game.actors.get(doc.actorId);
  return actor?.prototypeToken?.name || actor?.name || doc.name;
}

/**
 * From Foundry 14 an unlinked token's actor has a name of its own, which core sets from the token's name when the
 * token is created and never again. Should it follow the token's new number? Not if the GM renamed that actor.
 */
function renamesActor(doc) {
  if ( game.release.generation < 14 ) return false;
  const name = doc?.actor?.name;
  return !!name && ((name === game.actors.get(doc.actorId)?.name) || isRenameable(name, baseName(doc)));
}

/** Roll#toMessage options that whisper to the GM. Foundry 14 renamed roll modes to message modes. */
const gmOnly = () => (game.release.generation >= 14) ? { messageMode: "gm" } : { rollMode: "gmroll" };

async function numberScene(scene, newIds) {
  if ( !game.scenes.has(scene.id) ) return;
  const updates = new Map();
  const upd = id => { if ( !updates.has(id) ) updates.set(id, { _id: id }); return updates.get(id); };

  if ( setting("enabled") ) {
    const infos = scene.tokens.contents.map((d, order) => ({
      id: d.id, order, fresh: newIds.has(d.id), actorId: game.actors.has(d.actorId) ? d.actorId : null, linked: d.actorLink,
      number: numberOf(d), name: d.name, base: baseName(d), created: d._stats?.createdTime ?? 0
    }));
    const plan = planNumbers(infos, { always: setting("always"), high: scene.getFlag(MODULE_ID, "high") ?? {} });
    for ( const p of plan ) {
      const u = upd(p.id);
      u[`flags.${MODULE_ID}.number`] = p.number;
      if ( p.name ) {
        u.name = p.name;
        if ( renamesActor(scene.tokens.get(p.id)) ) u["delta.name"] = p.name;
      }
    }
    // Remember the highest number each creature has had here, so deleting the top ones doesn't free them up.
    if ( !foundry.utils.isEmpty(plan.high) ) await scene.setFlag(MODULE_ID, "high", plan.high);
  }

  const mode = setting("rollHP");
  for ( const id of newIds ) {
    const doc = scene.tokens.get(id);
    const actor = doc?.actor;
    if ( !actor ) continue;
    const ok = shouldRollHP({
      mode, systemMode: game.settings.settings.has("dnd5e.autoRollNPCHP") ? game.settings.get("dnd5e", "autoRollNPCHP") : "no",
      isNPC: actor.type === "npc", linked: doc.actorLink, minion: isMinion(actor),
      formula: actor.system?.attributes?.hp?.formula, copied: !foundry.utils.isEmpty(doc._source.delta?.system?.attributes?.hp ?? {})
    });
    if ( !ok ) continue;
    try {
      const roll = await new Roll(actor.system.attributes.hp.formula, actor.getRollData()).evaluate();
      const hp = Math.max(1, roll.total);
      Object.assign(upd(id), { "delta.system.attributes.hp.max": hp, "delta.system.attributes.hp.value": hp });
      if ( mode === "whisper" ) {
        const name = updates.get(id).name ?? doc.name;
        await roll.toMessage({
          flavor: game.i18n.format("TOKNUM.HPRolled", { name }),
          speaker: ChatMessage.getSpeaker({ token: doc }),
          flags: { [MODULE_ID]: { hp: true }, dnd5e: { roll: { type: "hitPoints" } } }
        }, gmOnly());
      }
    } catch (err) {
      console.warn(MODULE_ID, `couldn't roll hit points for ${doc.name}`, err);
    }
  }

  if ( updates.size ) await scene.updateEmbeddedDocuments("Token", [...updates.values()]);
}

Hooks.on("createToken", (doc, options) => {
  if ( options[MODULE_ID]?.skip ) return;
  queue(doc.parent, [doc.id]);
});

/* -------------------------------------------- */
/*  Badge                                       */
/* -------------------------------------------- */

/** Draw, move or remove a token's number badge (top-left corner). */
function drawBadge(token) {
  if ( !token || token.destroyed ) return;
  const n = numberOf(token);
  const show = n && setting("showBadges") && (game.user.isGM || setting("playersSee"));
  let badge = token.toknumBadge;
  if ( !show ) {
    if ( badge ) { badge.destroy({ children: true }); token.toknumBadge = null; }
    return;
  }
  const { w, h } = token;
  const { r, font } = badgeSize(w, h, setting("badgeScale"));
  const key = `${n}|${r}`;
  if ( !badge || badge.destroyed ) {
    badge = token.toknumBadge = token.addChild(new PIXI.Container());
    badge.eventMode = "none";
    badge.name = "toknum-badge";
  }
  if ( badge.toknumKey !== key ) {
    badge.removeChildren().forEach(c => c.destroy());
    const bg = new PIXI.Graphics();
    bg.lineStyle(Math.max(1.5, r * 0.12), 0xffffff, 0.95).beginFill(0x1b1b1b, 0.9).drawCircle(0, 0, r).endFill();
    badge.addChild(bg);
    const style = CONFIG.canvasTextStyle.clone();
    Object.assign(style, { fontSize: n > 99 ? Math.round(font * 0.7) : font, fill: 0xffffff, fontWeight: "bold",
      strokeThickness: 0, dropShadow: false });
    const PreciseText = foundry.canvas?.containers?.PreciseText ?? globalThis.PreciseText;
    const text = badge.addChild(new PreciseText(String(n), style));
    text.anchor.set(0.5, 0.5);
    badge.toknumKey = key;
  }
  badge.position.set(r * 0.85, r * 0.85);
  badge.zIndex = 100;
}

Hooks.on("drawToken", drawBadge);
Hooks.on("refreshToken", drawBadge);
Hooks.on("updateToken", (doc, changes) => {
  if ( foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || ("width" in changes) || ("height" in changes) ) {
    drawBadge(doc.object);
  }
});
