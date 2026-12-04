import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { associatedBonds, resolveBonds } from "../src/engine/season.mjs";
import { stackCatalogue } from "../src/engine/stack-traits.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { cleanUI, defaultState } from "../src/ui/state.mjs";

const data = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const db = { ...data, operators: [...data.operators, ...data.customCandidates] };
const find = name => db.operators.find(op => op.name === name);
const unit = (name, stackPos = "", stackEvents = {}, state = "elite", stackFacing = "right", other = {}) =>
  ({ operator: find(name).id, stackPos, stackEvents, state, stackFacing, ...other });
const leadFor = (row, equipment = []) => {
  const op = db.operators.find(rowOp => rowOp.id === row.operator);
  return { op, stateKey: row.state, bondIds: associatedBonds(op.states[row.state], equipment), equipment };
};
const solve = (lineup, bonds, stackPlan = {}, extra = {}, lead) =>
  resolveBonds(db, { bondMode: "manual", lineup, bonds, stackPlan, ...extra }, lead, { stackPreview: true });
const named = (result, bond, name) => result.stacks.rows.filter(row => row.bond === bond && row.unit === name);
const active = { count: 3 };

test("the season catalogue includes named stacking operators, all inherited backup slots and both phases", () => {
  for (const phase of ["initial", "elite"]) {
    const catalogue = stackCatalogue(db, phase);
    assert.ok(catalogue.length >= 130);
    for (const name of ["锏", "医疗", "Mon3tr", "凛御银灰", "华法琳", "薇薇安娜", "烈夏", "塔露拉", "铃兰", "塞雷娅"])
      assert.ok(catalogue.some(record => record.op.name.includes(name)), name);
    assert.ok(catalogue.some(record => record.op.category === "backup" && record.op.replacementFor === find("锏").id));
    for (const entry of catalogue) {
      const result = solve([unit(entry.op.name, "0,0", { gain: 1, casts: 2, nearKills: 3, kills: 2 }, phase,
        "right", { operator: entry.op.id })], {});
      assert.ok(Object.values(result.stacks.totals).every(row => Number.isFinite(row.permanent + row.temporary)), entry.op.id);
    }
  }
});

test("Warfarin grants the front operator an independent cap, with positioned Mon3tr and SilverAsh and shared Viviana", () => {
  const lineup = [
    unit("锏", "0,0", { deploy: 20, casts: 40 }),
    unit("阿米娅（医疗）", "-1,0"),
    unit("华法琳", "0,-1", {}, "elite", "down"),
    unit("Mon3tr", "1,1"),
    unit("凛御银灰", "1,0", {}, "elite", "left"),
    unit("薇薇安娜", "5,5"),
  ];
  const result = solve(lineup, { kjeragShip: active, kazimierzShip: active, lethaniaShip: active });
  const degen = named(result, "kjeragShip", "锏").find(row => row.stage === "战斗");
  const [warfarin] = named(result, "kjeragShip", "华法琳");
  assert.deepEqual([degen.baseCap, degen.cap, degen.permanent], [48, 162, 162]);
  assert.deepEqual([warfarin.baseCap, warfarin.cap, warfarin.permanent, warfarin.receiver], [14, 57, 57, "锏"]);
  const extras = named(result, "kjeragShip", "阿米娅（医疗）");
  assert.deepEqual(extras.map(row => row.extra), [22, 58]);
  assert.equal(result.stacks.totals.kjeragShip.permanent, 299);
  const beyond = solve(lineup, { kjeragShip: active }, { bonusAfterCap: true });
  assert.equal(beyond.stacks.totals.kjeragShip.permanent, 339);
  const alternative = solve(lineup, { kjeragShip: active }, { flatFirst: true });
  assert.equal(named(alternative, "kjeragShip", "锏").find(row => row.stage === "战斗").cap, 192);
});

test("SilverAsh raises his own granted cap without coordinates and affects only qualifying front operators", () => {
  const setup = [
    unit("凛御银灰", "", { casts: 20 }, "initial"),
    unit("华法琳", "0,-1", {}, "initial", "down"),
  ];
  const result = solve(setup, { skillfulShip: active });
  assert.ok(result.stacks.rows.some(row => row.unit === "凛御银灰" && row.receiver === "凛御银灰" && row.note.includes("75%")));
  setup[0].stackPos = "0,0";
  const covered = solve(setup, { skillfulShip: active });
  const [grant] = named(covered, "skillfulShip", "华法琳");
  assert.equal(grant.baseCap, 7);
  assert.equal(grant.cap, 12);
  assert.equal(grant.permanent, 12);
  const wrong = solve([unit("华法琳", "0,-1", {}, "elite", "left"), unit("锏", "0,0", { casts: 5 })],
    { kjeragShip: active });
  assert.equal(named(wrong, "kjeragShip", "华法琳").length, 0);
});

test("acquisition works before activation and the Investor threshold is checked at each acquisition", () => {
  const result = solve([unit("灰喉", "", { gain: 1 }, "initial"), unit("锡人", "", { gain: 2 }, "initial")],
    { investShip: { count: 3, permanent: 96 } });
  assert.equal(result.stacks.totals.preciShip.permanent, 2);
  assert.deepEqual(named(result, "investShip", "锡人").map(row => [row.permanent, row.uses]), [[20, 5]]);
  assert.equal(result.view.preciShip.active, false);
  const horn = solve([unit("角峰", "", { gain: 3, priorGains: 6 }, "initial")], {});
  assert.equal(horn.stacks.totals.kjeragShip.permanent, 23);
});

test("active conditions, board-only prep traits and manual/automatic populations stay distinct", () => {
  const scene = [unit("慕斯", "0,0", {}, "initial"), unit("焰尾", "1,0", {}, "elite", "right", { bench: true })];
  const inactive = solve(scene, { victoriaShip: { count: 2 } });
  assert.equal(inactive.stacks.totals.victoriaShip.permanent, 0);
  assert.equal(named(inactive, "victoriaShip", "慕斯")[0].note, "盟约未激活");
  const result = solve(scene, { victoriaShip: active, kazimierzShip: active });
  assert.equal(result.stacks.totals.victoriaShip.permanent, 3);
  assert.equal(result.stacks.totals.kazimierzShip.permanent, 0);
  const automatic = solve(scene, { victoriaShip: active }, {}, { bondMode: "lineup" });
  assert.equal(automatic.view.victoriaShip.count, 1);
  assert.equal(automatic.stacks.totals.victoriaShip.permanent, 0);
});

test("combat triggers use blackboard thresholds and distinguish battle gains from temporary layers", () => {
  const lineup = [unit("烈夏", "0,0", { kills: 2 }, "initial"), unit("折桠", "1,0", {}, "initial"),
    unit("塔露拉", "2,0", {}, "elite"), unit("冻河", "3,0", { nearKills: 3 }, "initial")];
  const result = solve(lineup, { ursusShip: { count: 6, temporary: 2 }, swiftShip: active });
  assert.equal(named(result, "ursusShip", "塔露拉")[0].temporary, 8);
  assert.equal(named(result, "swiftShip", "冻河")[0].uses, 1);
  assert.equal(result.stacks.totals.ursusShip.temporary, 2 + 4 + 8 + 8);
  assert.equal(result.stacks.totals.ursusShip.permanent, 1);
  const after = solve(lineup, { ursusShip: { count: 6, temporary: 2 } }, { nextPrep: true });
  assert.equal(after.stacks.totals.ursusShip.permanent, 3);
  assert.equal(after.stacks.totals.ursusShip.temporary, 0);
});

test("the snapshot feeds damage exactly once and the manual baseline remains editable", () => {
  const row = unit("锏", "0,0", { gain: 1, deploy: 3 });
  const lead = leadFor(row);
  const env = { analysisMode: "timeline", bondMode: "manual", lineup: [row], enemy: { def: 400 },
    bonds: { kjeragShip: { count: 3, permanent: 5 }, kazimierzShip: active, lethaniaShip: active } };
  const config = { operator: row.operator, state: row.state, module: "none", skill: "none" };
  const preview = solve([row], env.bonds, {}, {}, lead);
  assert.equal(preview.view.kjeragShip.permanent, 5);
  assert.equal(preview.stacks.totals.kjeragShip.permanent, 69);
  const applied = calculate(db, config, { ...env, stackPlan: { apply: true } });
  const original = calculate(db, config, env);
  assert.equal(applied.ctx.bonds.view.kjeragShip.permanent, 69);
  assert.equal(applied.normal.frame.ctx.rt.bondDelta.kjeragShip, undefined);
  assert.equal(original.normal.frame.ctx.rt.bondDelta.kjeragShip, 16);
  assert.ok(applied.normal.dps > original.normal.dps);
  assert.equal(env.bonds.kjeragShip.permanent, 5);
});

test("local configuration retains positions, application and trigger counts without enabling old configs", () => {
  const ui = defaultState();
  assert.equal(cleanUI({ ...ui, env: { ...ui.env, stackPlan: undefined } }, db).env.stackPlan.apply, false);
  ui.tab = "stacks";
  ui.env.stackPlan.apply = true;
  ui.env.lineup = [unit("华法琳", "0,1", { casts: 6 }, "elite", "left")];
  const restored = cleanUI(JSON.parse(JSON.stringify(ui)), db);
  assert.equal(restored.tab, "stacks");
  assert.equal(restored.env.stackPlan.apply, true);
  assert.deepEqual(restored.env.lineup[0].stackEvents, { casts: 6 });
  assert.equal(restored.env.lineup[0].stackFacing, "left");
});
