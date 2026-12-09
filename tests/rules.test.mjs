import { test } from "node:test";
import assert from "node:assert/strict";
import { isRenameable, numberedName, planNumbers, shouldRollHP, badgeSize } from "../scripts/rules.mjs";

const tok = (id, extra = {}) => ({ id, actorId: "hy", linked: false, number: null, name: "Hyena", base: "Hyena",
  created: Number(id.replace(/\D/g, "")) || 0, ...extra });

test("isRenameable", () => {
  assert.ok(isRenameable("Hyena", "Hyena"));
  assert.ok(isRenameable("Hyena 12", "Hyena"));
  assert.ok(!isRenameable("Spotty", "Hyena"));
  assert.ok(!isRenameable("Hyena the Bold", "Hyena"));
  assert.ok(isRenameable("Giant (Fire) 2", "Giant (Fire)"), "regex characters in names");
  assert.ok(!isRenameable("Hyena", ""));
  assert.equal(numberedName("Hyena ", 3), "Hyena 3");
});

test("a lone creature isn't numbered", () => {
  assert.deepEqual(planNumbers([tok("t1")]), []);
  assert.deepEqual(planNumbers([tok("t1")], { always: true }), [{ id: "t1", number: 1, name: "Hyena 1" }]);
});

test("the second copy numbers both", () => {
  assert.deepEqual(planNumbers([tok("t1"), tok("t2")]), [
    { id: "t1", number: 1, name: "Hyena 1" }, { id: "t2", number: 2, name: "Hyena 2" }]);
});

test("existing numbers are kept and new tokens count on from the highest", () => {
  const out = planNumbers([tok("t1", { number: 1, name: "Hyena 1" }), tok("t3", { number: 3, name: "Hyena 3" }),
    tok("t5"), tok("t6")]);
  assert.deepEqual(out, [{ id: "t5", number: 4, name: "Hyena 4" }, { id: "t6", number: 5, name: "Hyena 5" }]);
});

test("deleting the top numbers doesn't free them: counting goes on from the high-water mark", () => {
  const out = planNumbers([tok("t1", { number: 1, name: "Hyena 1" }), tok("t2", { number: 2, name: "Hyena 2" }), tok("t9")],
    { high: { hy: 5 } });
  assert.deepEqual([...out], [{ id: "t9", number: 6, name: "Hyena 6" }]);
  assert.deepEqual(out.high, { hy: 6 });
});

test("with none of its numbered tokens left, a creature starts again at 1", () => {
  const out = planNumbers([tok("t8"), tok("t9")], { high: { hy: 5 } });
  assert.deepEqual(out.map(u => u.number), [1, 2]);
  assert.deepEqual(out.high, { hy: 2 });
});

test("a lone token that already has a number keeps it, nothing changes", () => {
  assert.deepEqual(planNumbers([tok("t2", { number: 2, name: "Hyena 2" })]), []);
});

test("a copied token with the same number gets a new one; the older keeps it", () => {
  const out = planNumbers([tok("t9", { number: 2, name: "Hyena 2" }), tok("t1", { number: 1, name: "Hyena 1" }),
    tok("t4", { number: 2, name: "Hyena 2" })]);
  assert.deepEqual(out, [{ id: "t9", number: 3, name: "Hyena 3" }]);
});

test("a just-placed copy loses a shared number even when timestamps tie", () => {
  const out = planNumbers([tok("a", { number: 1, name: "Hyena 1", created: 5, fresh: true }),
    tok("b", { number: 1, name: "Hyena 1", created: 5 })]);
  assert.deepEqual(out, [{ id: "a", number: 2, name: "Hyena 2" }]);
});

test("a pasted copy gets a new number even when its copied number is free", () => {
  const out = planNumbers([tok("t1", { number: 1, name: "Hyena 1" }), tok("t9", { number: 3, name: "Hyena 3", fresh: true })],
    { high: { hy: 5 } });
  assert.deepEqual([...out], [{ id: "t9", number: 6, name: "Hyena 6" }]);
});

test("a renamed token gets a number but keeps its name", () => {
  const out = planNumbers([tok("t1"), tok("t2", { name: "Spotty" })]);
  assert.deepEqual(out, [{ id: "t1", number: 1, name: "Hyena 1" }, { id: "t2", number: 2 }]);
});

test("linked tokens and tokens without actors are left alone; actors are numbered separately", () => {
  const out = planNumbers([
    tok("t1", { linked: true }), tok("t2", { linked: true }), tok("t3", { actorId: null }), tok("t4", { actorId: null }),
    tok("t5", { actorId: "wolf", base: "Wolf", name: "Wolf" }), tok("t6", { actorId: "wolf", base: "Wolf", name: "Wolf" }),
    tok("t7")
  ]);
  assert.deepEqual(out, [{ id: "t5", number: 1, name: "Wolf 1" }, { id: "t6", number: 2, name: "Wolf 2" }]);
});

test("shouldRollHP", () => {
  const base = { mode: "silent", systemMode: "no", isNPC: true, linked: false, minion: false, formula: "5d8+5" };
  assert.ok(shouldRollHP(base));
  assert.ok(!shouldRollHP({ ...base, mode: "off" }));
  assert.ok(!shouldRollHP({ ...base, systemMode: "yes" }), "dnd5e already rolled");
  assert.ok(!shouldRollHP({ ...base, minion: true }), "minions keep fixed HP");
  assert.ok(!shouldRollHP({ ...base, linked: true }));
  assert.ok(!shouldRollHP({ ...base, isNPC: false }));
  assert.ok(!shouldRollHP({ ...base, formula: " " }));
  assert.ok(!shouldRollHP({ ...base, copied: true }));
});

test("badgeSize scales with the token and has a minimum", () => {
  assert.deepEqual(badgeSize(100, 100), { r: 13, font: 16 });
  assert.equal(badgeSize(20, 20).r, 9);
  assert.equal(badgeSize(100, 100, 2).r, 26);
});
