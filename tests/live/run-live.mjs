/**
 * Live test of [Grainserver] Token Numbering on a private Foundry instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test). Needs no LegendKeeper access.
 *
 *   node tests/live/run-live.mjs [instance=tn1]
 *
 * Runs on Foundry 13 with dnd5e 5 and on Foundry 14 with dnd5e 6, whichever the instance has (FK_LIVE_HOME picks the
 * home). A release covers both, so run it on one instance of each.
 *
 * Creates the instance on first use (a copy of the test world, with the FoundryKeeper module removed so
 * nothing talks to LegendKeeper), links this checkout in as the grainserver-token-numbering module (and
 * ../minions-git as grainserver-minions and ../auto-defeat as auto-defeat, when they're there, to check them together), holds the instance's
 * test lock, runs the checks in a headless Chrome as GM user claude2, then stops the server again.
 *
 * Env: FK_LIVE_HOME, FOUNDRY_USER (default claude2), HEADED=1, KEEP_UP=1 (leave the server running),
 *      SHOTS (screenshot folder, default <FK_LIVE_HOME>/token-numbering-shots).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "../..");
const HOME = resolve(process.env.FK_LIVE_HOME ?? join(homedir(), "Documents/FoundryKeeper/live-test"));
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "tn1";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "token-numbering-shots"));
const USER = process.env.FOUNDRY_USER ?? "claude2";
const win = process.platform === "win32";

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: process.env });
  if (r.status !== 0) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};
function link(target, at) {
  try { if (lstatSync(at)) rmSync(at, { recursive: false, force: true }); } catch {}
  symlinkSync(resolve(target), at, win ? "junction" : "dir");
}

// 1. Instance: create once, swap FoundryKeeper out for this module.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const fkLink = join(INST, "Data/modules/foundrykeeper");
try { if (lstatSync(fkLink)) rmSync(fkLink, { recursive: false, force: true }); } catch {}
link(MODULE_DIR, join(INST, "Data/modules/grainserver-token-numbering"));
const MINIONS_DIR = join(HOME, "minions-git");
const withMinions = existsSync(join(MINIONS_DIR, "module.json"));
if ( withMinions ) link(MINIONS_DIR, join(INST, "Data/modules/grainserver-minions"));
// [Grainserver] Auto Defeat (unzipped release in live-test/auto-defeat), when it's there.
const AUTO_DEFEAT_DIR = join(HOME, "auto-defeat");
const withAutoDefeat = existsSync(join(AUTO_DEFEAT_DIR, "module.json"));
if ( withAutoDefeat ) link(AUTO_DEFEAT_DIR, join(INST, "Data/modules/auto-defeat"));
const meta = JSON.parse(readFileSync(join(INST, "instance.json"), "utf8"));
const URL_ = `http://127.0.0.1:${meta.port}`;

// 2. Lock (same format as fk-live, so `fk-live down` and the idle timer respect it).
const lockFile = join(INST, "test.lock");
try { writeFileSync(lockFile, `token numbering live test pid ${process.pid} ${new Date().toISOString()}\n`, { flag: "wx" }); }
catch (e) {
  if (e.code !== "EEXIST") throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if (alive) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, `token numbering live test pid ${process.pid} ${new Date().toISOString()}\n`);
}
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log(`KEEP_UP set: server left running (stop with fk-live stop ${NAME})`); return; }
  try { fk("stop", NAME); } catch (e) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

// 3. Run.
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let browser;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED,
    args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  let phase = "login";
  page.on("pageerror", e => errors.push(`[${phase}] ${e.stack ?? e}`));
  // Deprecated Foundry or dnd5e calls made by this module (the warning's stack names our files).
  const deprecated = new Set();
  page.on("console", m => {
    const text = m.text();
    if ( /deprecated/i.test(text) && /modules\/grainserver-token-numbering\//.test(text) ) deprecated.add(text);
  });
  page.on("console", m => { if ( (m.type() === "error") && /grainserver|toknum/i.test(m.text()) ) errors.push(m.text()); });

  const login = async () => {
    await page.goto(`${URL_}/join`);
    await page.selectOption('select[name="userid"], select[name="userId"]', { label: USER });
    await page.click('button[name="join"]');
    await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
  };
  await login();

  const MOD = "grainserver-token-numbering";
  const needsReload = await page.evaluate(async ({ MOD, withMinions, withAutoDefeat }) => {
    const conf = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    const want = { [MOD]: true, foundrykeeper: false, ...(withMinions ? { "grainserver-minions": true } : {}),
      ...(withAutoDefeat ? { "auto-defeat": true } : {}) };
    if ( Object.entries(want).every(([k, v]) => !!conf[k] === v) ) return false;
    await game.settings.set("core", "moduleConfiguration", { ...conf, ...want });
    return true;
  }, { MOD, withMinions, withAutoDefeat });
  if ( needsReload ) { await page.waitForTimeout(1000); await login(); }
  const versions = await page.evaluate(MOD => ({
    foundry: game.version, dnd5e: game.system.version, active: game.modules.get(MOD)?.active,
    api: !!game.modules.get(MOD)?.api, title: game.modules.get(MOD)?.title,
    verified: game.modules.get(MOD)?.availability === CONST.PACKAGE_AVAILABILITY_CODES.VERIFIED,
    minions: game.modules.get("grainserver-minions")?.active ?? false,
    autoDefeat: game.modules.get("auto-defeat")?.active ?? false,
    modules: game.modules.filter(m => m.active).map(m => m.id)
  }), MOD);
  console.log("versions", JSON.stringify(versions));
  check("module active with API", versions.active && versions.api);
  check("Foundry lists the module as verified for this version", versions.verified);
  check("title has the [Grainserver] prefix", versions.title === "[Grainserver] Token Numbering", versions.title);

  phase = "fixture";
  await page.evaluate(async MOD => {
    for ( const s of game.scenes.filter(s => s.name === "Numbering Test") ) await s.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("TN ")) ) await a.delete();
    for ( const m of game.messages.filter(m => m.getFlag(MOD, "hp")) ) await m.delete();
    const npc = (name, hp, formula, extra = {}) => ({ name, type: "npc", img: "icons/svg/mystery-man.svg",
      system: { attributes: { hp: { value: hp, max: hp, formula } }, ...(extra.system ?? {}) },
      prototypeToken: { actorLink: false, name }, items: extra.items ?? [] });
    await Actor.create(npc("TN Hyena", 22, "5d8"));
    await Actor.create(npc("TN Ogre", 59, "7d10+21"));
    await Actor.create(npc("TN Wolf", 11, "2d8+2"));
    await Actor.create(npc("TN Rat", 7, "2d8", { system: { details: { type: { value: "beast", subtype: "Minion" } } },
      items: [{ name: "Minion", type: "feat", system: { identifier: "minion" } }] }));
    await Actor.create({ name: "TN Hero", type: "character", img: "icons/svg/mystery-man.svg",
      prototypeToken: { actorLink: true, name: "TN Hero" } });
    await game.settings.set(MOD, "rollHP", "whisper");
    await game.settings.set(MOD, "always", false);
    await game.settings.set(MOD, "enabled", true);
    await game.settings.set("dnd5e", "autoRollNPCHP", "no");
    const scene = await Scene.create({ name: "Numbering Test", width: 3000, height: 2000, grid: { size: 100 } });
    const drawn = new Promise(r => Hooks.on("canvasReady", c => { if ( c.scene?.id === scene.id ) r(); }));
    await scene.activate();
    if ( canvas.scene?.id !== scene.id ) await scene.view();
    await Promise.race([drawn, new Promise(r => setTimeout(r, 15000))]);
    let x = 100;
    // The creature a token was made from: on Foundry 14 its own actor has the numbered name.
    const kind = t => game.actors.get(t.actorId)?.name;
    window.tn = {
      kind,
      MOD,
      drop: async (name, n = 1, extra = {}) => {
        const a = game.actors.getName(name);
        const data = Array.from({ length: n }, () => ({ ...a.prototypeToken.toObject(), actorId: a.id,
          x: (x += 100) % 2900, y: 100 + Math.floor(x / 2900) * 100, ...extra }));
        return (await canvas.scene.createEmbeddedDocuments("Token", data)).map(d => d.id);
      },
      settle: () => new Promise(r => setTimeout(r, 600)),
      of: name => canvas.scene.tokens.filter(t => kind(t) === name)
        .map(t => ({ id: t.id, name: t.name, n: t.getFlag(MOD, "number") ?? null,
          max: t.actor.system.attributes.hp.max, hp: t.actor.system.attributes.hp.value })),
      hpMsgs: () => game.messages.filter(m => m.getFlag(MOD, "hp")).length
    };
  }, MOD);
  await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "Numbering Test", null, { timeout: 30000 });

  phase = "numbering";
  const one = await page.evaluate(async () => { await tn.drop("TN Hyena"); await tn.settle(); return { t: tn.of("TN Hyena"), msgs: tn.hpMsgs() }; });
  check("a lone hyena keeps its plain name", one.t.length === 1 && one.t[0].name === "TN Hyena" && one.t[0].n === null, JSON.stringify(one));
  check("its hit points are rolled from 5d8 (whispered)", one.t[0].max >= 5 && one.t[0].max <= 40 && one.t[0].hp === one.t[0].max && one.msgs === 1, JSON.stringify(one));
  const hpWhisper = await page.evaluate(MOD => { const m = game.messages.find(m => m.getFlag(MOD, "hp")); return { whisper: m.whisper.length, blind: m.blind }; }, MOD);
  check("the HP roll is whispered to the GM", hpWhisper.whisper > 0 && !hpWhisper.blind, JSON.stringify(hpWhisper));

  const two = await page.evaluate(async () => { await tn.drop("TN Hyena"); await tn.settle(); return tn.of("TN Hyena"); });
  check("a second hyena numbers both: 1 and 2", JSON.stringify(two.map(t => [t.name, t.n])) === '[["TN Hyena 1",1],["TN Hyena 2",2]]', JSON.stringify(two));

  const five = await page.evaluate(async () => { await tn.drop("TN Hyena", 3); await tn.settle(); return tn.of("TN Hyena"); });
  const nums = five.map(t => t.n);
  check("three dropped at once get 3, 4, 5", JSON.stringify(nums) === "[1,2,3,4,5]" && five.every(t => t.name === `TN Hyena ${t.n}`), JSON.stringify(five));
  const maxes = new Set(five.map(t => t.max));
  check("each hyena rolled its own hit points", five.every(t => t.max >= 5 && t.max <= 40) && maxes.size > 1, JSON.stringify([...maxes]));

  // Copy and paste of Hyena 2: same number and HP in the data. It gets a new number and keeps the pasted HP.
  const paste = await page.evaluate(async MOD => {
    const src = canvas.scene.tokens.find(t => t.getFlag(MOD, "number") === 2);
    await src.actor.update({ "system.attributes.hp.value": 3 });
    const data = src.toObject(); delete data._id; data.x += 50;
    const [d] = await canvas.scene.createEmbeddedDocuments("Token", [data]);
    await tn.settle();
    const t = canvas.scene.tokens.get(d.id);
    return { name: t.name, n: t.getFlag(MOD, "number"), hp: t.actor.system.attributes.hp.value, max: t.actor.system.attributes.hp.max,
      srcMax: src.actor.system.attributes.hp.max, src: [src.name, src.getFlag(MOD, "number")] };
  }, MOD);
  check("a pasted copy of Hyena 2 becomes Hyena 6; the original keeps 2", paste.name === "TN Hyena 6" && paste.n === 6 && paste.src[1] === 2 && paste.src[0] === "TN Hyena 2", JSON.stringify(paste));
  check("the pasted copy keeps the copied hit points", paste.hp === 3 && paste.max === paste.srcMax, JSON.stringify(paste));

  // Foundry 14 gives an unlinked token's actor the token's name, so the new number has to reach the actor too.
  if ( Number(versions.foundry.split(".")[0]) >= 14 ) {
    const names = await page.evaluate(() => canvas.scene.tokens.map(t => [t.name, t.actor?.name]));
    check("each numbered token's own actor has the numbered name", names.every(([t, a]) => t === a), JSON.stringify(names));
  }

  const ren = await page.evaluate(async () => { const [id] = await tn.drop("TN Hyena", 1, { name: "Spotty" }); await tn.settle(); return tn.of("TN Hyena").find(t => t.id === id); });
  check("a token with its own name gets number 7 but keeps the name", ren?.name === "Spotty" && ren?.n === 7, JSON.stringify(ren));

  const gap = await page.evaluate(async MOD => {
    const del = canvas.scene.tokens.filter(t => [3, 4].includes(t.getFlag(MOD, "number"))).map(t => t.id);
    await canvas.scene.deleteEmbeddedDocuments("Token", del);
    const [id] = await tn.drop("TN Hyena"); await tn.settle();
    return tn.of("TN Hyena").find(t => t.id === id);
  }, MOD);
  check("after removing 3 and 4, the next hyena is 8 (no reuse)", gap?.n === 8 && gap?.name === "TN Hyena 8", JSON.stringify(gap));

  const top = await page.evaluate(async MOD => {
    const del = canvas.scene.tokens.filter(t => [7, 8].includes(t.getFlag(MOD, "number"))).map(t => t.id);
    await canvas.scene.deleteEmbeddedDocuments("Token", del);
    const [id] = await tn.drop("TN Hyena"); await tn.settle();
    return tn.of("TN Hyena").find(t => t.id === id);
  }, MOD);
  check("after removing the top numbers 7 and 8, the next hyena is 9 (still no reuse)", top?.n === 9 && top?.name === "TN Hyena 9", JSON.stringify(top));

  // Copy Hyena 9, delete it, then paste: the copy gets 10, not its old 9.
  const repaste = await page.evaluate(async MOD => {
    const src = canvas.scene.tokens.find(t => t.getFlag(MOD, "number") === 9);
    const data = src.toObject(); delete data._id;
    await src.delete();
    const [d] = await canvas.scene.createEmbeddedDocuments("Token", [data]);
    await tn.settle();
    const t = canvas.scene.tokens.get(d.id);
    return { name: t.name, n: t.getFlag(MOD, "number") };
  }, MOD);
  check("pasting a copy of a deleted Hyena 9 gives Hyena 10", repaste.n === 10 && repaste.name === "TN Hyena 10", JSON.stringify(repaste));

  // A damaged token placed with HP rolling off, then pasted with it on: the copy keeps the damage.
  const wolf = await page.evaluate(async MOD => {
    await game.settings.set(MOD, "rollHP", "off");
    const [id] = await tn.drop("TN Wolf"); await tn.settle();
    const src = canvas.scene.tokens.get(id);
    await src.actor.update({ "system.attributes.hp.value": 4 });
    await game.settings.set(MOD, "rollHP", "whisper");
    const data = src.toObject(); delete data._id; data.x += 50;
    const [d] = await canvas.scene.createEmbeddedDocuments("Token", [data]);
    await tn.settle();
    const t = canvas.scene.tokens.get(d.id);
    return { name: t.name, hp: t.actor.system.attributes.hp.value, max: t.actor.system.attributes.hp.max };
  }, MOD);
  check("a pasted damaged token keeps its damage when HP rolling is on", wolf.hp === 4 && wolf.max === 11 && wolf.name === "TN Wolf 2", JSON.stringify(wolf));

  const others = await page.evaluate(async () => {
    await tn.drop("TN Ogre"); await tn.drop("TN Hero", 2); await tn.settle();
    return { ogre: tn.of("TN Ogre"), hero: tn.of("TN Hero") };
  });
  check("a lone ogre isn't numbered", others.ogre.length === 1 && others.ogre[0].n === null && others.ogre[0].name === "TN Ogre", JSON.stringify(others.ogre));
  check("linked tokens (the hero) are never numbered", others.hero.length === 2 && others.hero.every(t => t.n === null && t.name === "TN Hero"), JSON.stringify(others.hero));

  phase = "minions";
  const rats = await page.evaluate(async () => { await tn.drop("TN Rat", 3); await tn.settle(); return tn.of("TN Rat"); });
  check("minions are numbered too", JSON.stringify(rats.map(t => t.name)) === '["TN Rat 1","TN Rat 2","TN Rat 3"]', JSON.stringify(rats));
  check("minions keep their fixed 7 hit points (no roll)", rats.every(t => t.max === 7 && t.hp === 7), JSON.stringify(rats));

  if ( versions.minions ) {
    const grp = await page.evaluate(async () => {
      const docs = canvas.scene.tokens.filter(t => tn.kind(t.document ?? t) === "TN Rat");
      const g = await game.modules.get("grainserver-minions").api.createGroup(docs);
      const combat = await Combat.create({ scene: canvas.scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", docs.map(d => ({ tokenId: d.id, sceneId: canvas.scene.id, actorId: d.actorId })));
      await new Promise(r => setTimeout(r, 1000));
      const before = game.combat.combatants.map(c => c.name);
      // Kill the rat that carries the entry: the entry moves on, numbers stay.
      const carrier = game.combat.combatants.contents[0].token;
      await carrier.actor.update({ "system.attributes.hp.value": 0 });
      await new Promise(r => setTimeout(r, 1500));
      const after = game.combat.combatants.map(c => ({ name: c.name, token: c.token?.name }));
      return { group: g?.name, before, after, carrier: carrier.name, rats: tn.of("TN Rat").map(t => [t.name, t.n]) };
    });
    check("Minions groups the numbered rats under one entry", grp.before.length === 1 && /TN Rat/.test(grp.before[0]) && /3/.test(grp.before[0]), JSON.stringify(grp));
    check("when the carrier dies the entry moves to another numbered rat; numbers unchanged",
      grp.after.length === 1 && grp.after[0].token !== grp.carrier && /^TN Rat \d$/.test(grp.after[0].token)
      && JSON.stringify(grp.rats) === '[["TN Rat 1",1],["TN Rat 2",2],["TN Rat 3",3]]', JSON.stringify(grp));
    await page.evaluate(async () => { for ( const c of game.combats.filter(c => c.scene?.id === canvas.scene.id) ) await c.delete(); });
  } else console.log("SKIP  Minions checks (no minions-git checkout next to the live-test folder)");

  phase = "badge";
  const badge = await page.evaluate(MOD => {
    const t = canvas.tokens.placeables.find(t => t.document.getFlag(MOD, "number") === 1 && tn.kind(t.document ?? t) === "TN Hyena");
    const b = t?.toknumBadge;
    const text = b?.children.find(c => typeof c.text === "string")?.text;
    const plain = canvas.tokens.placeables.find(t => tn.kind(t.document ?? t) === "TN Ogre");
    return { has: !!b && !b.destroyed && b.visible && b.parent === t, text, plain: !!plain?.toknumBadge };
  }, MOD);
  check("numbered token shows a badge with its number", badge.has && badge.text === "1", JSON.stringify(badge));
  check("an unnumbered token has no badge", !badge.plain, JSON.stringify(badge));
  await page.evaluate(() => canvas.animatePan({ x: 600, y: 200, scale: 1.5, duration: 0 }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, "1-badges.png") });
  const off = await page.evaluate(async MOD => {
    await game.settings.set(MOD, "showBadges", false);
    const gone = canvas.tokens.placeables.every(t => !t.toknumBadge);
    await game.settings.set(MOD, "showBadges", true);
    const back = canvas.tokens.placeables.some(t => t.toknumBadge);
    return { gone, back };
  }, MOD);
  check("turning badges off hides them, on brings them back", off.gone && off.back, JSON.stringify(off));

  if ( versions.autoDefeat ) {
    phase = "auto-defeat";
    const ad = await page.evaluate(async MOD => {
      const docs = canvas.scene.tokens.filter(t => tn.kind(t) === "TN Hyena"
        && [1, 2].includes(t.getFlag(MOD, "number")));
      const combat = await Combat.create({ scene: canvas.scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", docs.map(d => ({ tokenId: d.id, sceneId: canvas.scene.id, actorId: d.actorId })));
      const h1 = docs.find(d => d.getFlag(MOD, "number") === 1);
      await h1.actor.update({ "system.attributes.hp.value": 0 });
      await new Promise(r => setTimeout(r, 1500));
      const c1 = combat.combatants.find(c => c.tokenId === h1.id);
      const [nid] = await tn.drop("TN Hyena"); await tn.settle();
      const fresh = canvas.scene.tokens.get(nid);
      const res = { defeated: c1?.isDefeated ?? null, removed: !c1, name: h1.name, n: h1.getFlag(MOD, "number"),
        badge: !!h1.object?.toknumBadge, fresh: [fresh.name, fresh.getFlag(MOD, "number")],
        combatants: combat.combatants.map(c => c.name) };
      await combat.delete();
      await h1.actor.update({ "system.attributes.hp.value": h1.actor.system.attributes.hp.max });
      return res;
    }, MOD);
    check("with Auto Defeat: Hyena 1 at 0 HP is defeated (or removed) and keeps its name, number and badge",
      (ad.defeated === true || ad.removed) && ad.name === "TN Hyena 1" && ad.n === 1 && ad.badge, JSON.stringify(ad));
    check("with Auto Defeat: a hyena added mid-combat still gets the next number", /^TN Hyena \d+$/.test(ad.fresh[0]) && ad.fresh[1] >= 11, JSON.stringify(ad));
  } else console.log("SKIP  Auto Defeat checks (no auto-defeat folder next to the live-test folder)");

  phase = "dnd5e-roll";
  const sys = await page.evaluate(async MOD => {
    await game.settings.set("dnd5e", "autoRollNPCHP", "silent");
    const before = tn.hpMsgs();
    await tn.drop("TN Ogre"); await tn.settle();
    const ogres = tn.of("TN Ogre");
    await game.settings.set("dnd5e", "autoRollNPCHP", "no");
    return { msgs: tn.hpMsgs() - before, ogres };
  }, MOD);
  check("with dnd5e's own HP roll on, the module doesn't roll again", sys.msgs === 0, JSON.stringify(sys));
  check("the second ogre numbers both ogres", JSON.stringify(sys.ogres.map(t => t.name)) === '["TN Ogre 1","TN Ogre 2"]', JSON.stringify(sys.ogres));

  phase = "settings";
  const off2 = await page.evaluate(async MOD => {
    await game.settings.set(MOD, "rollHP", "off");
    await game.settings.set(MOD, "always", true);
    await canvas.scene.deleteEmbeddedDocuments("Token", canvas.scene.tokens.filter(t => tn.kind(t.document ?? t) === "TN Ogre").map(t => t.id));
    await tn.drop("TN Ogre"); await tn.settle();
    const always = tn.of("TN Ogre");
    await game.settings.set(MOD, "always", false);
    await game.settings.set(MOD, "enabled", false);
    await tn.drop("TN Ogre"); await tn.settle();
    const disabled = tn.of("TN Ogre");
    await game.settings.set(MOD, "enabled", true);
    return { always, disabled };
  }, MOD);
  check("'number the first token too' numbers a lone ogre; HP roll off keeps 59", off2.always.length === 1 && off2.always[0].name === "TN Ogre 1" && off2.always[0].max === 59, JSON.stringify(off2.always));
  check("with numbering off a new token isn't numbered", off2.disabled.length === 2 && off2.disabled[1].n === null && off2.disabled[1].name === "TN Ogre", JSON.stringify(off2.disabled));

  check("no page errors", errors.length === 0, errors.join("\n"));
  check("no deprecated calls from this module", deprecated.size === 0, [...deprecated].join("\n"));

  await page.evaluate(async MOD => {
    await game.settings.set(MOD, "rollHP", "off");
    for ( const c of game.combats.filter(c => c.scene?.name === "Numbering Test") ) await c.delete();
    for ( const s of game.scenes.filter(s => s.name === "Numbering Test") ) await s.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("TN ")) ) await a.delete();
  }, MOD);
  await page.evaluate(() => game.logOut()).catch(() => {});
} catch (e) {
  console.error(e);
  check("run completed", false, e.message);
} finally {
  await browser?.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
process.exitCode = failed.length ? 1 : 0;
