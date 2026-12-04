import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { associatedBonds, resolveBonds } from "../src/engine/season.mjs";
import { stackCatalogue } from "../src/engine/stack-traits.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { cleanUI, defaultState } from "../src/ui/state.mjs";
import { stackBoardAction } from "../src/ui/stack-board.mjs";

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
  assert.ok(beyond.stackMaximum.uncertain.has("kjeragShip"));
  lineup[0].stackEvents = {};
  const maximum = solve(lineup, { kjeragShip: active }).stackMaximum;
  assert.equal(maximum.totals.kjeragShip.permanent, 299);
  assert.equal(maximum.uncertain.size, 0);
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
  ui.env.stackPlan.boardOnly = true;
  ui.env.stackPlan.basis = "maximum";
  ui.stackView.boardSelected = "0,1";
  ui.env.lineup = [unit("华法琳", "0,1", { casts: 6 }, "elite", "left", { stackLimits: { casts: 9 } })];
  const restored = cleanUI(JSON.parse(JSON.stringify(ui)), db);
  assert.equal(restored.tab, "stacks");
  assert.equal(restored.env.stackPlan.apply, true);
  assert.equal(restored.env.stackPlan.boardOnly, true);
  assert.equal(restored.env.stackPlan.basis, "maximum");
  assert.equal(restored.stackView.boardSelected, "0,1");
  assert.deepEqual(restored.env.lineup[0].stackEvents, { casts: 6 });
  assert.deepEqual(restored.env.lineup[0].stackLimits, { casts: 9 });
  assert.equal(restored.env.lineup[0].stackFacing, "left");
});

test("Archetto copies can give each other prep layers without counting as two distinct members", () => {
  const pair = [unit("空弦", "0,0"), unit("空弦", "1,0")];
  const precision = { preciShip: active, visiShip: active };
  const unidirectional = solve(pair, precision, { boardOnly: true });
  assert.equal(unidirectional.stackMaximum.gains.preciShip, 18);
  assert.deepEqual(named(unidirectional, "preciShip", "空弦").map(row => [row.key, row.receiverKey, row.permanent]),
    [[0, 0, 6], [0, 1, 6], [1, 1, 6]]);
  pair[1].stackFacing = "left";
  const reciprocal = solve(pair, precision, { boardOnly: true });
  assert.equal(reciprocal.stackMaximum.gains.preciShip, 24);
  assert.equal(reciprocal.stackMaximum.gains.visiShip, 24);
  const initial = solve(pair.map(row => ({ ...row, state: "initial" })), precision, { boardOnly: true });
  assert.equal(initial.stackMaximum.gains.preciShip, 12);
  const automatic = solve(pair, precision, { boardOnly: true }, { bondMode: "lineup" },
    leadFor(unit("灰喉")));
  assert.equal(automatic.view.preciShip.count, 1);
  assert.equal(automatic.stackMaximum.gains.preciShip ?? 0, 0);
});

test("Warfarin and Archetto add separate battle and prep layers for the covered copy", () => {
  const lineup = [unit("华法琳", "-1,0"), unit("空弦", "0,0", { casts: 2 }),
    unit("空弦", "1,0", {}, "elite", "left")];
  const precision = { preciShip: { ...active, permanent: 8 } };
  const result = solve(lineup, precision, { boardOnly: true });
  assert.equal(result.stackCurrent.gains.preciShip, 28);
  assert.equal(result.stackMaximum.gains.preciShip, 38);
  assert.equal(result.stackMaximum.totals.preciShip.permanent, 46);
  const [grant] = result.stackMaximum.rows.filter(row => row.bond === "preciShip" && row.unit === "华法琳");
  assert.deepEqual([grant.receiverKey, grant.uses, grant.required, grant.permanent], [1, 7, 7, 14]);
  lineup[1].stackLimits = { casts: 3 };
  const bounded = solve(lineup, precision, { boardOnly: true });
  assert.equal(bounded.stackMaximum.gains.preciShip, 30);
});

test("Warfarin and Heyak share casts with independent caps, including transformed Agile", () => {
  const lineup = [
    unit("华法琳", "-1,0"),
    unit("霍尔海雅", "0,0", { casts: 2 }, "elite", "right",
      { equipment: ["chess_item_6_03_e_a", "chess_item_2_10_e_a"] }),
    unit("灰喉", "1,0"),
  ];
  const extra = { bondMode: "lineup" };
  const result = solve(lineup, {}, { boardOnly: true, basis: "maximum" }, extra);
  assert.equal(result.view.skillfulShip.activation, 2);
  assert.equal(result.view.skillfulShip.active, true);
  assert.deepEqual([...result.stacks.units[1].ids], ["arcaneShip", "preciShip", "skillfulShip"]);
  assert.equal(result.stackCurrent.gains.skillfulShip, 20);
  assert.equal(result.stackMaximum.gains.skillfulShip, 30);
  assert.deepEqual(result.stackMaximum.rows.filter(row => row.bond === "skillfulShip" && row.stage === "战斗")
    .map(row => [row.unit, row.uses, row.required, row.cap, row.permanent]),
    [["霍尔海雅", 7, 2, 16, 16], ["华法琳", 7, 7, 14, 14]]);
  assert.equal(result.stackMaximum.gains.preciShip, 30);
  const applied = resolveBonds(db, { bondMode: "lineup", lineup, bonds: {},
    stackPlan: { apply: true, boardOnly: true, basis: "maximum" } }, leadFor(lineup[1]));
  assert.equal(applied.view.skillfulShip.permanent, 30);
  const banned = solve(lineup, {}, { boardOnly: true }, { ...extra, difficulty: "mode_multi_funny" });
  assert.equal(banned.view.skillfulShip.banned, true);
  assert.equal(banned.stackMaximum.gains.skillfulShip ?? 0, 0);
  lineup[1].equipment = ["chess_item_6_03_e_a"];
  const missing = solve(lineup, {}, { boardOnly: true }, extra);
  assert.equal(missing.view.skillfulShip.activation, 1);
  assert.equal(missing.stackMaximum.gains.skillfulShip ?? 0, 0);
});

test("uncapped battle triggers need explicit budgets and conversions do not count as new layers", () => {
  const tally = [unit("烈夏", "0,0", { kills: 2 }, "initial")];
  const env = { ursusShip: { count: 6, permanent: 5, temporary: 2 } };
  const open = solve(tally, env, { nextPrep: true });
  assert.ok(open.stackMaximum.uncertain.has("ursusShip"));
  assert.equal(open.stackCurrent.gains.ursusShip, 12);
  tally[0].stackLimits = { kills: 3 };
  const known = solve(tally, env, { nextPrep: true });
  assert.equal(known.stackMaximum.uncertain.size, 0);
  assert.equal(known.stackMaximum.gains.ursusShip, 16);
  assert.equal(known.stackMaximum.totals.ursusShip.temporary, 0);
});

test("Intensive Care best case respects one random recipient per tier", () => {
  const lineup = [unit("华法琳", "0,0", {}, "elite", "up"), unit("霍尔海雅", "1,0")];
  const result = solve(lineup, { preciShip: active, arcaneShip: active, skillfulShip: active },
    { boardOnly: true, shopLevel: 5 }, { strategy: "band_takecare" });
  const care = snapshot => snapshot.rows.filter(row => row.stage === "开战策略" && row.permanent > 0);
  assert.equal(care(result.stackCurrent).length, 3);
  const best = care(result.stackMaximum);
  assert.deepEqual(best.map(row => row.bond), ["arcaneShip", "preciShip"]);
  assert.ok(best.every(row => row.uses === 1 && row.receiverKey === 1));
  assert.equal(result.stackMaximum.uncertain.size, 0);
});

test("each season shortcut equips an actual converter and accessory", () => {
  const supported = new Set(db.equipment.flatMap(item => item.grantsBond ? [item.grantsBond] : []));
  assert.equal(supported.size, 18);
  for (const id of supported) {
    const op = db.operators.find(row => row.states.initial.slots === 2 && !row.states.initial.bonds.includes(id));
    const row = unit(op.name, "0,0", {}, "initial", "right", { operator: op.id, equipment: [] });
    const ui = defaultState();
    ui.env.lineup = [row];
    ui.stackView.boardSelected = "0,0";
    stackBoardAction(db, ui, "stack-board-convert", id);
    const equipment = row.equipment.map(gear => db.equipment.find(item => item.id === gear));
    assert.equal(equipment.length, 2, id);
    assert.ok(equipment[0].copiesEquipmentBonds, id);
    assert.equal(equipment[1].quality, "base", id);
    assert.ok(associatedBonds(op.states.initial, equipment).has(id), id);
  }
});

test("quick conversion preserves an equipped advanced accessory and can switch a full conversion pair", () => {
  const row = unit("霍尔海雅", "0,0", {}, "elite", "right", { equipment: ["chess_item_2_10_e_b"] });
  const ui = defaultState();
  ui.env.lineup = [row];
  ui.stackView.boardSelected = "0,0";
  stackBoardAction(db, ui, "stack-board-convert", "skillfulShip");
  assert.deepEqual(row.equipment, ["chess_item_2_10_e_b", "chess_item_6_03_e_a"]);
  stackBoardAction(db, ui, "stack-board-convert", "victoriaShip");
  assert.deepEqual(row.equipment, ["chess_item_1_01_e_a", "chess_item_6_03_e_a"]);
  stackBoardAction(db, ui, "stack-board-convert", "arcaneShip");
  assert.deepEqual(row.equipment, ["chess_item_1_01_e_a", "chess_item_6_03_e_a"]);
  row.equipment = ["chess_item_2_10_e_b", "chess_item_3_02_e_b"];
  assert.match(stackBoardAction(db, ui, "stack-board-convert", "victoriaShip"), /请先腾出装备栏/);
  assert.deepEqual(row.equipment, ["chess_item_2_10_e_b", "chess_item_3_02_e_b"]);
});

test("remove targets one copy and reset only clears positioned field units", () => {
  const first = unit("空弦", "0,0");
  const second = unit("空弦", "1,0");
  const reserve = unit("霍尔海雅", "2,0", {}, "elite", "right", { bench: true });
  const draft = unit("华法琳");
  const ui = defaultState();
  ui.env.lineup = [first, second, reserve, draft];
  ui.stackView.boardSelected = "1,0";
  stackBoardAction(db, ui, "stack-board-remove");
  assert.deepEqual(ui.env.lineup, [first, reserve, draft]);
  assert.equal(ui.stackView.boardSelected, "");
  stackBoardAction(db, ui, "stack-board-reset");
  assert.deepEqual(ui.env.lineup, [reserve, draft]);
  assert.equal(ui.env.bonds.preciShip.permanent, 75);
});
