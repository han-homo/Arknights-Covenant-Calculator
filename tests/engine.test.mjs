import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attribute, attackInterval, attackTiming, attacksInWindow, damagePacket, effectiveResistance, modifier, normalizeEnemy, EVENT, addDot } from "../src/engine/rules.mjs";
import { associatedBonds, equippedOperator, resolveBonds } from "../src/engine/season.mjs";
import { addBattleLayers, addElement, procPackets } from "../src/engine/combat-effects.mjs";
import { combatFrame, combatRuntime, packetResults, prepareCombat } from "../src/engine/operators.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { defaultState, encodeCsv, parseLayers, applyLocalData } from "../src/ui/state.mjs";

const catalog = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url)));
const gray = { operator: "char_367_swllow", state: "initial", skill: "default",
  equipment: ["chess_item_3_09_e_a"] };
const empty = { analysisMode: "static", bondMode: "manual", bonds: {}, enemy: { def: 450, res: 30 },
  assumptions: { seconds: 60 } };
const precise = { ...empty, bonds: { preciShip: { count: 3, permanent: 75 } } };
function near(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-7, actual + " ≈ " + expected); }
const packet = (type, atk = 1000) => ({ atk, type });

test("four modifier stages and negative final multiplier", () => {
  const mods = [modifier("atk", "add", 100), modifier("atk", "rate", 0.2), modifier("atk", "rate", 0.3),
    modifier("atk", "finalAdd", 200), modifier("atk", "scale", 2), modifier("atk", "scale", -0.4)];
  near(attribute(1000, mods), 2220);
  assert.equal(attribute(100, [{ stage: "rate", value: -3 }]), 0);
});

test("physical, arts and elemental flooring; true damage and injury are separate", () => {
  const enemy = normalizeEnemy({ def: 2000, res: 100, elementRes: 100, injuryRes: 100 });
  for (const type of ["physical", "arts", "element", "injury"]) near(damagePacket(packet(type), enemy).amount, 50);
  near(damagePacket(packet("true"), enemy).amount, 1000);
  near(damagePacket(packet("injury"), enemy, { damageScales: [2] }).amount, 50);
});

test("fixed reduction, percent reduction and fixed/percent penetration are independent", () => {
  const enemy = normalizeEnemy({ def: 1000, res: 80 });
  const d = [{ stage: "add", value: -100 }, { stage: "rate", value: -0.2 }];
  near(effectiveResistance(1000, d, 120, 0.25), 450);
  near(damagePacket(packet("physical"), enemy, { defMods: d, defPen: 120, defPenRate: 0.25 }).amount, 550);
  near(damagePacket(packet("arts"), enemy, { resPen: 20, resPenRate: 0.5 }).amount, 700);
});

test("damage conversion compares mitigation before vulnerability and scaling", () => {
  const enemy = normalizeEnemy({ def: 700, res: 20, frail: .2 });
  const type = damagePacket({ ...packet("physical"), weak: true }, enemy, { damageScales: [1.5] });
  assert.equal(type.type, "arts");
  near(type.amount, 1440);
  assert.equal(damagePacket({ ...packet("arts"), weak: true }, normalizeEnemy({ def: 10, res: 80 })).type, "physical");
});

test("attack speed default lower bound and effective upper limit", () => {
  near(attackInterval(1.2, 0), 6);
  near(attackInterval(1.2, 2000), 0.2);
  near(attackInterval(1.2, 0, 0), 12);
});

test("attack cooldown snaps to the closest 20 Hz frame and gives speed breakpoints", () => {
  const base = attackTiming(1, 136);
  near(base.cooldown, 100 / 136);
  assert.equal(base.frames, 15);
  near(base.seconds, 15 / 20);
  near(base.perSecond, 20 / 15);
  assert.equal(attackTiming(1, 137).frames, 15);
  assert.equal(attackTiming(1, 143).frames, 14);
  assert.equal(attackTiming(0.725, 100).frames, 15);
  assert.equal(attackTiming(0.724, 100).frames, 14);
  assert.equal(attackTiming(2.85, 100).frames, 57);
  assert.equal(attackTiming(1, 136, { fps: 30 }).frames, 22);
  assert.equal(attackTiming(0.001, 600).frames, 1);
  assert.equal(attacksInWindow(16, 0, 15), 22);
  assert.equal(attacksInWindow(16, 0.60, 15), 21);
  assert.equal(attacksInWindow(16, 16, 15), 0);
});

test("Mountain base interval multiplier and timepiece speed multiplier combine before rounding", () => {
  const config = { operator: "char_264_f12yin", skill: "skchr_f12yin_3", state: "elite",
    equipment: ["chess_item_4_11_e_a"], module: "none" };
  const result = calculate(catalog, config, { ...empty, assumptions: { aspdAdd: 30, speedScale: 1.1 } });
  near(result.normal.frame.timing.effectiveSpeed, (100 + 30) * 1.1);
  near(result.skill.frame.timing.base, 0.78 * 1.7);
  near(result.skill.frame.timing.effectiveSpeed, (100 + 30) * (1 - 0.25) * 1.1);
  assert.equal(result.normal.frame.timing.frames, 11);
  assert.equal(result.skill.frame.timing.frames, 25);
});

test("measured frame overrides feed attack recovery, sustained rates and the finite skill window", () => {
  const result = calculate(catalog, { ...gray, normalFrames: 20, skillFrames: 16 }, precise);
  assert.equal(result.normal.frame.timing.mode, "measured");
  assert.equal(result.skill.frame.timing.frames, 16);
  near(result.normal.dps, 567);
  near(result.recharge, 37);
  assert.equal(result.skill.impacts, 20);
  near(result.skill.damage, result.skill.hit * 20);
});

test("timeline attack starts stay on the frame grid at the quantized cadence", () => {
  const result = calculate(catalog, { ...gray, skill: "none" }, { ...precise, analysisMode: "timeline",
    assumptions: { seconds: 4, deployAt: 0.081, firstAttack: 0.049 } }, { trace: true });
  const hits = result.timeline.log.filter(row => row.event === EVENT.ATTACK);
  assert.deepEqual(hits.map(row => row.frame), [3, 18, 33, 48, 63, 78]);
  for (const row of hits) near(row.t, row.frame / 20);
});

test("inactive level zero differs from activated level zero", () => {
  const config = { ...gray, equipment: [] };
  const scenario = { ...empty, bonds: { preciShip: { count: 2, permanent: 0 } } };
  const bas = calculate(catalog, config, empty);
  const active = calculate(catalog, config, scenario);
  near(active.normal.atk, bas.normal.atk * 1.1);
  assert.equal(active.ctx.bonds.view.preciShip.active, true);
  assert.equal(bas.ctx.bonds.view.preciShip.active, false);
});

test("separate personnel and stack thresholds and global target effects", () => {
  const config = { ...gray, equipment: [] };
  const frame = (count, layers) => calculate(catalog, config, { ...empty,
    bonds: { raidShip: { count, permanent: layers }, preciShip: { count, permanent: layers } } }).normal.frame;
  assert.equal(frame(1, 500).attrs.aspd, 106);
  assert.equal(frame(2, 49).attrs.aspd, 106);
  assert.equal(frame(2, 50).attrs.aspd, 156);
  assert.equal(frame(2, 500).damageEffects.defPenRate, 0);
  near(frame(3, 0).damageEffects.defPenRate, 0.3);
});

test("lineup counts distinct operators; elite counts duplicates and economy counts bench", () => {
  const lineup = [
    { operator: "char_367_swllow", state: "elite" }, { operator: "char_367_swllow", state: "elite" },
    { operator: "char_4211_snhunt", state: "initial" }, { operator: "char_4147_mitm", state: "initial", bench: true },
    { operator: "char_341_sntlla", state: "initial", bench: true },
  ];
  const row = resolveBonds(catalog, { bondMode: "lineup", lineup }).view;
  assert.equal(row.preciShip.count, 2);
  assert.equal(row.suntShip.phaseCount, 2);
  assert.equal(row.visiShip.count, 2);
  assert.equal(row.visiShip.active, true);
});

test("Harmonize only contributes to existing Core covenants", () => {
  const row = resolveBonds(catalog, { bondMode: "manual", bonds: { maniShip: { count: 1 }, yanShip: { count: 2 } } }).view;
  assert.equal(row.yanShip.activation, 3);
  assert.equal(row.yanShip.active, true);
  assert.equal(row.iberiaShip.activation, 0);
});

test("initial and elite state use scenario levels rather than standard max stats", () => {
  const initial = prepareCombat(catalog, gray, empty);
  const elite = prepareCombat(catalog, { ...gray, state: "elite" }, empty);
  assert.deepEqual([initial.state.phase, initial.state.actualLevel, initial.source.level], [1, 55, 4]);
  assert.deepEqual([elite.state.phase, elite.state.actualLevel, elite.source.level], [2, 50, 7]);
  assert.equal(initial.state.favorPoint, 0);
  assert.notEqual(initial.panel.atk, elite.panel.atk);
  assert.equal(elite.modulePhase.level, 1);
});

test("manual verified Graythroat attack timings and damage per hit", () => {
  const result = calculate(catalog, gray, precise);
  assert.equal(result.status, "verified");
  assert.equal(result.normal.atk, 882);
  near(result.normal.aspd, 136);
  near(result.normal.hit, 882 - 450 * 0.7);
  assert.equal(result.normal.frame.timing.frames, 15);
  near(result.normal.dps, 567 * 20 / 15);
  const skillHit = 3 * (392 * (1 + .1 + .012 * 75 + .25 + .15) - 315);
  near(result.skill.hit, skillHit);
  near(result.skill.dps, skillHit * 20 / 15);
  assert.equal(result.skill.impacts, 22);
  near(result.skill.damage, skillHit * 22);
  near(result.cycleDps, (567 * 37 + skillHit * 22) / (37 * 15 / 20 + 16));
});

test("per-segment mitigation differs from summing the raw attack first", () => {
  const result = calculate(catalog, gray, { ...empty, enemy: { def: 10000, res: 100 } });
  near(result.skill.hit, result.skill.atk * 0.05 * 3);
  assert.equal(result.skill.rows.length, 3);
});

test("expected critical damage is weighted after the defense floor", () => {
  const prepared = prepareCombat(catalog, gray, empty);
  const f = combatFrame(prepared, combatRuntime(), 0);
  f.enemy = normalizeEnemy({ def: 115 });
  f.fx.crit = [{ prob: .3, scale: 1.5 }];
  const result = packetResults(f, packet("physical", 100));
  near(result.reduce((sum, row) => sum + row.amount, 0), 5 * .7 + 35 * .3);
});

test("added damage is tagged derived and cannot trigger itself", () => {
  const prepared = prepareCombat(catalog, { ...gray, equipment: ["chess_item_3_14_e_a"] }, empty);
  const f = combatFrame(prepared, combatRuntime(), 0);
  const procs = procPackets(f, EVENT.DAMAGE, { type: "physical", amount: 100 });
  assert.equal(procs.length, 1);
  assert.equal(procs[0].derived, true);
  assert.deepEqual(procPackets(f, EVENT.DAMAGE, { ...procs[0], amount: 35 }), []);
});

test("probability and damage ratio keep their separate weights", () => {
  const frame = { fx: { procs: [{ event: EVENT.DAMAGE, damageRatio: 0.1, type: "injury",
    prob: 0.25, derived: true }] }, attrs: { atk: 1000 }, op: { name: "Test" }, specs: {} };
  const [result] = procPackets(frame, EVENT.DAMAGE, { amount: 50, weight: 0.5 });
  near(result.fixed, 10);
  near(result.weight, .125);
});

test("DOT cap and one-source poison snapshot refresh", () => {
  const target = { dots: [] };
  const dot = { key: "dot", every: 1, duration: 10, cap: 2, packet: { fixed: 20 } };
  addDot(target, dot, 0);
  addDot(target, dot, .2);
  addDot(target, { ...dot, packet: { fixed: 100 } }, .4);
  assert.equal(target.dots.length, 2);
  near(target.dots[0].end, 10.4);
  addDot(target, { ...dot, key: "poison", cap: 1, keepSnapshot: true }, .1);
  addDot(target, { ...dot, key: "poison", cap: 1, keepSnapshot: true, packet: { fixed: 99 } }, .7);
  assert.equal(target.dots.find(row => row.key === "poison").packet.fixed, 20);
});

test("element types build separately and boss threshold is 2000", () => {
  const target = { elementUntil: 0, injury: {}, defReduction: 0 };
  assert.equal(addElement(target, "water", 1500, 0, true), null);
  assert.equal(addElement(target, "burn", 1000, 1, true), null);
  assert.equal(addElement(target, "water", 500, 2, true).fixed, 5000);
  assert.equal(target.defReduction, 120);
  assert.equal(addElement(target, "burn", 2000, 5, true), null);
  assert.equal(addElement(target, "burn", 2000, 11, true).fixed, 7000);
});

test("timeline respects attack recovery, blocking during skill and cast delay", () => {
  const result = calculate(catalog, gray, { ...precise, analysisMode: "timeline",
    assumptions: { seconds: 80, castDelay: 0.5 } }, { trace: true });
  assert.equal(result.status, "estimate");
  const hits = result.timeline.log.filter(row => row.event === EVENT.ATTACK && row.note === "普攻");
  const first = result.timeline.log.findIndex(row => row.event === EVENT.SKILL_START);
  near(result.timeline.firstCast, (25 * 15 + 10) / 20);
  near(result.timeline.firstEnd - result.timeline.firstCast, 16);
  assert.ok(hits.length >= 26 && first > 0 && result.timeline.casts >= 2);
  const during = result.timeline.log.slice(first, result.timeline.log.findIndex(row => row.event === EVENT.SKILL_END));
  assert.ok(during.filter(row => row.event === EVENT.DAMAGE).length > 60);
  assert.equal(new Set(during.map(row => row.sp)).size, 1);
});

test("natural recovery, attack replacement, no-cost passive and permanent toggles", () => {
  const scenario = { ...empty, analysisMode: "timeline", assumptions: { seconds: 100, seed: 5 } };
  const first = calculate(catalog, { ...gray, skill: "skchr_swllow_1", equipment: [] }, scenario);
  assert.ok(first.timeline.firstCast >= 5 && first.timeline.firstCast < 6);
  const wild = calculate(catalog, { operator: "char_496_wildmn", state: "initial", skill: "skchr_wildmn_1" }, scenario);
  assert.equal(wild.timeline.firstCast, 0);
  assert.equal(wild.timeline.casts, 1);
  const mountain = calculate(catalog, { operator: "char_264_f12yin", state: "initial", skill: "skchr_f12yin_2" }, scenario);
  near(mountain.timeline.firstCast, 9);
  assert.equal(mountain.timeline.casts, 1);
  assert.equal(mountain.skill.duration, Infinity);
});

test("receiving hits is the only charge source for on-hit defensive skill", () => {
  const config = { operator: "char_4207_branch", state: "initial", skill: "skchr_branch_1" };
  const scenario = { ...empty, analysisMode: "timeline", assumptions: { seconds: 60 } };
  assert.equal(calculate(catalog, config, scenario).timeline.casts, 0);
  near(calculate(catalog, config, { ...scenario, assumptions: { seconds: 60, incomingEvery: 1 } }).timeline.firstCast, 16);
});

test("charges can be stored while no targets are in range", () => {
  const config = { ...gray, state: "elite", skill: "skchr_swllow_1", equipment: [] };
  const env = { ...empty, analysisMode: "timeline", assumptions: { seconds: 12, enterAt: 10 } };
  const report = calculate(catalog, config, env, { trace: true });
  const first = report.timeline.log.find(item => item.event === EVENT.SKILL_START);
  assert.equal(first.t, 10);
  assert.ok(first.sp >= report.normal.frame.adjustedCost);
  assert.ok(report.timeline.casts >= 2);
});

test("equipment fusion and four-slot exception follow current chess data", () => {
  const op = catalog.operators.find(row => row.id === "char_618_acrbot");
  const items = equippedOperator(op, "initial", ["chess_item_6_01_e_a", "chess_item_5_05_e_a",
    "chess_item_3_06_e_a", "chess_item_1_01_e_a"], catalog);
  assert.equal(op.states.initial.slots, 4);
  assert.deepEqual(items.map(item => item.id), ["chess_item_6_12_e_a", "chess_item_3_06_e_a", "chess_item_1_01_e_a"]);
  assert.ok(associatedBonds(op.states.initial, items).has("emptyShip"));
});

test("Shapeshifter pairs with every seasonal conversion accessory, including advanced gear", () => {
  const state = { bonds: ["emptyShip"] };
  const copy = catalog.equipment.filter(item => item.copiesEquipmentBonds);
  assert.deepEqual(copy.map(item => item.id), ["chess_item_6_03_e_a"]);
  const accessories = catalog.equipment.filter(item => item.grantsBond);
  assert.equal(accessories.length, 47);
  assert.equal(new Set(accessories.map(item => item.family)).size, 24);
  assert.deepEqual([...new Set(accessories.map(item => item.grantsBond))].sort(), [
    "arcaneShip", "docShip", "egirShip", "iberiaShip", "indomShip", "kazimierzShip", "kjeragShip", "lethaniaShip",
    "preciShip", "raidShip", "sargonShip", "siracusaShip", "skillfulShip", "steadShip", "swiftShip", "ursusShip",
    "victoriaShip", "yanShip",
  ]);
  for (const item of accessories) {
    assert.deepEqual([...associatedBonds(state, [item])], ["emptyShip"], item.id);
    assert.deepEqual([...associatedBonds(state, [item, ...copy])], ["emptyShip", item.grantsBond], item.id);
    assert.deepEqual([...associatedBonds({ bonds: [item.grantsBond] }, [item, ...copy])], [item.grantsBond]);
  }
  const incompatible = catalog.equipment.find(item => item.id === "chess_item_5_01_e_a");
  assert.deepEqual([...associatedBonds(state, copy)], ["emptyShip"]);
  assert.deepEqual([...associatedBonds(state, [incompatible, ...copy])], ["emptyShip"]);
});

test("manual activation gates the added covenant's damage and merging accessories preserves membership", () => {
  const copy = "chess_item_6_03_e_a";
  const baseHammer = "chess_item_1_01_e_a";
  const advancedHammer = "chess_item_1_01_e_b";
  const config = { ...gray, skill: "none" };
  const env = { ...empty, enemy: { def: 0, res: 0 }, bonds: { victoriaShip: { count: 3 } } };
  const solve = (equipment, situation = env) => calculate(catalog, { ...config, equipment }, situation);
  near(solve([baseHammer]).normal.hit, 392 * 1.15);
  const added = solve([baseHammer, copy]);
  assert.deepEqual([...added.ctx.bondIds], ["preciShip", "victoriaShip"]);
  assert.equal(added.ctx.bonds.view.victoriaShip.count, 3);
  near(added.normal.hit, 392 * 1.15 * 1.25);
  const upgraded = solve([copy, baseHammer, baseHammer]);
  assert.deepEqual(upgraded.ctx.equipment.map(item => item.id), [copy, advancedHammer]);
  near(upgraded.normal.hit, solve([advancedHammer, copy]).normal.hit);
  const inactive = solve([copy, baseHammer], { ...env, bonds: { victoriaShip: { count: 2, permanent: 100 } } });
  assert.equal(inactive.ctx.bonds.view.victoriaShip.active, false);
  near(inactive.normal.hit, 392 * 1.15);
});

test("lineup activation sees the calculated loadout and equips teammates independently", () => {
  const copy = "chess_item_6_03_e_a";
  const hammer = "chess_item_1_01_e_a";
  const config = { ...gray, skill: "none", equipment: [copy, hammer] };
  const allies = ["char_185_frncat", "char_4177_brigid"].map(operator => ({ operator, state: "initial" }));
  const present = { operator: config.operator, state: config.state };
  const env = { ...empty, bondMode: "lineup", lineup: [...allies, present], enemy: { def: 0, res: 0 } };
  const report = calculate(catalog, config, env);
  assert.equal(report.ctx.bonds.view.victoriaShip.count, 3);
  assert.equal(report.ctx.bonds.view.victoriaShip.active, true);
  near(report.normal.hit, 392 * 1.15 * 1.25);
  const removed = calculate(catalog, { ...config, equipment: [hammer] }, env);
  assert.equal(removed.ctx.bonds.view.victoriaShip.count, 2);
  near(removed.normal.hit, 392 * 1.15);
  const teammate = { ...present, operator: "char_4211_snhunt", equipment: [copy, hammer] };
  const separate = { ...env, lineup: [...allies, teammate] };
  assert.equal(resolveBonds(catalog, separate).view.victoriaShip.count, 3);
  assert.equal(resolveBonds(catalog, { ...env, lineup: [...allies,
    { ...teammate, equipment: [copy] }, { ...present, equipment: [hammer] }] }).view.victoriaShip.count, 2);
});

test("battle trait caps trigger on their own event only", () => {
  const p = prepareCombat(catalog, { operator: "char_127_estell", state: "initial" },
    { ...empty, bonds: { sargonShip: { count: 3 } } });
  const rt = combatRuntime();
  addBattleLayers(p, rt, EVENT.DAMAGE);
  assert.equal(rt.bondDelta.sargonShip, undefined);
  for (let i = 0; i < 5; i++) addBattleLayers(p, rt, EVENT.SKILL_START);
  assert.equal(rt.bondDelta.sargonShip, 3);
});

test("arbitrary theoretical layers remain distinct and invalid input is safe", () => {
  const settings = { ...empty, bonds: { preciShip: { count: 2, permanent: 1000000, temporary: 4 } },
    enemy: { def: "Infinity", res: -99 }, assumptions: { seconds: "bad" } };
  const high = calculate(catalog, gray, settings);
  assert.ok(high.normal.atk > 1000000);
  assert.equal(high.ctx.bonds.view.preciShip.permanent, 1000000);
  assert.equal(high.ctx.enemy.def, 0);
  assert.deepEqual(parseLayers("500，25, 50 -2 25 invalid"), [25, 50, 500]);
});

test("missing data is labelled; a healing record never ranks as damage", () => {
  const missing = calculate(catalog, { operator: "unknown" }, empty);
  assert.equal(missing.status, "unavailable");
  assert.ok(missing.messages[0].length);
  const healing = calculate(catalog, { operator: "char_4042_lumen", state: "initial" }, empty);
  assert.equal(healing.status, "healing");
  const complex = calculate(catalog, { operator: "char_249_mlyss", state: "initial" }, empty);
  assert.equal(complex.normal.dps, null);
});

test("independent source deals damage without inheriting operator attack and penetration", () => {
  const config = { ...gray, skill: "none" };
  const scenario = { ...empty, analysisMode: "timeline", assumptions: { seconds: 10, defPenRate: 1 } };
  const base = calculate(catalog, config, scenario);
  const next = calculate(catalog, config,
    { ...scenario, external: [{ type: "physical", name: "unit", fixed: 500, every: 2, start: 1 }] });
  near(next.cumulative - base.cumulative, 5 * 50);
});

test("configuration export and data import preserve sources and reject wrong season", () => {
  const row = structuredClone(catalog.operators.find(op => op.id === gray.operator));
  row.id = "local-test";
  const installed = applyLocalData(catalog, { schema: 1, season: catalog.meta.id, operators: [row] });
  assert.equal(installed.operators.at(-1).userImported, true);
  assert.throws(() => applyLocalData(catalog, { schema: 1, season: "V2", operators: [row] }));
  assert.throws(() => applyLocalData(catalog, { schema: 1, season: catalog.meta.previousConfigId, operators: [row] }));
  assert.equal(defaultState().config.trust, 0);
  assert.ok(encodeCsv([["=IF(1,2,3)", 'a"b']]).includes("'=IF"));
});
