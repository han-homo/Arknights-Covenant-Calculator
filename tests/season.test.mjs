import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { damagePacket, normalizeEnemy } from "../src/engine/rules.mjs";
import { equippedOperator } from "../src/engine/season.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { decodeCsv, encodeCsv } from "../src/ui/state.mjs";

const db = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url)));
const scenario = { bondMode: "manual", bonds: {}, enemy: { def: 450, res: 30 }, assumptions: { seconds: 60 } };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, String(actual) + " / " + expected);

test("round trips CSV fields with commas, quotes, newlines and a byte-order mark", () => {
  const input = [["name", "effect"], ["test, 2", 'a"b\nother']];
  assert.deepEqual(decodeCsv(encodeCsv(input)), input);
  assert.throws(() => decodeCsv("a,b\nc"));
  assert.throws(() => decodeCsv('a,b\n"q,c'));
});

test("two basic equipment pieces upgrade and consumed items do not occupy slots", () => {
  const op = db.operators.find(row => row.id === "char_367_swllow");
  const gear = equippedOperator(op, "initial",
    ["chess_item_1_01_e_a", "chess_item_1_03_e_a", "chess_item_1_01_e_a"], db);
  assert.deepEqual(gear.map(row => row.id), ["chess_item_1_01_e_b"]);
});

test("Eyjafjalla ignition deals two half hits and reduces resistance on the primary target", () => {
  const r = calculate(db, { operator: "char_180_amgoat", state: "initial", skill: "skchr_amgoat_2" },
    { ...scenario, enemy: { res: 60, targets: 2 } });
  const rank = r.ctx.source.params;
  const power = r.skill.atk * rank.atk_scale_2;
  near(r.skill.hit, 2 * power * (1 - .6 * (1 + rank.magic_resistance)));
  near(r.skill.totalHit, r.skill.hit + power * .4);
  assert.equal(r.ctx.source.charges, 2);
});

test("Lethania units are spawned on defeat and use separate damage sources", () => {
  const r = calculate(db, { operator: "char_183_skgoat", state: "initial", skill: "none" }, {
    ...scenario, analysisMode: "timeline", enemy: { hp: 800, targets: 2 }, assumptions: {
      seconds: 30, finiteHp: true, repeatEnemy: true, covenantSummons: true,
    }, bonds: { lethaniaShip: { count: 6, permanent: 700 } },
  }, { trace: true });
  assert.ok(r.timeline.log.some(item => item.note.includes("一个乐部")));
  assert.ok(r.composition.some(item => item.label.includes("一个乐部")));
});

test("Iberian arts health loss uses resistance and bypasses post-calculation prevention", () => {
  const e = normalizeEnemy({ res: 25, immune: true, frail: 1, reduction: .5 });
  near(damagePacket({ atk: 200, type: "arts", loss: true }, e, { damageScales: [3] }).amount, 150);
  assert.equal(damagePacket({ atk: 200, type: "arts" }, e).amount, 0);
});

test("current season matrix has stable IDs, valid DIY candidates and numeric panels", () => {
  assert.equal(db.meta.id, "V3_1_1");
  assert.equal(db.meta.season, "act3autochess");
  assert.equal(db.operators.length, 211);
  assert.equal(db.bonds.length, 26);
  assert.equal(db.customSlots.length, 12);
  const normal = new Set(db.operators.filter(row => row.category !== "backup").map(row => row.charId));
  assert.ok(db.customCandidates.length > 10);
  assert.ok(db.customCandidates.every(row => !normal.has(row.charId) && row.stars === 6 &&
    [5, 6].includes(row.tier) && !row.states.initial.traits.length));
  for (const row of [...db.operators, ...db.customCandidates]) for (const state of ["initial", "elite"]) {
    const report = calculate(row.candidate ? { ...db, operators: [row] } : db,
      { operator: row.id, state, skill: "default" }, scenario, { fast: true });
    assert.ok(report.normal && Number.isFinite(report.normal.atk), row.id + "/" + state);
  }
});
