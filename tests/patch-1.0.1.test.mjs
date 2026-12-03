import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { kaltonProfile } from "../src/engine/morphis.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { EVENT } from "../src/engine/rules.mjs";

const base = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const db = { ...base, operators: [...base.operators, ...base.customCandidates] };
const get = id => db.operators.find(op => op.id === id);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + " != " + expected);
const run = (operator, config = {}, env = {}) => calculate(db, {
  operator, state: "elite", module: "none", skill: "default", ...config,
}, { enemy: { def: 450, res: 30 }, ...env, assumptions: { fps: 30, seconds: 60, ...env.assumptions } }, { trace: true });
const morphis = (skill = "default", env = {}, config = {}) =>
  run("diy6.char_4152_morphs", { skill: skill === "default" ? skill : "skchr_morphs_" + skill, ...config }, env);
const at = (id, count, permanent = 0) => ({ [id]: { count, permanent } });

test("V3_1_1 changes the fixed pool, covenant membership, passbook, strategies and boss HP", () => {
  assert.equal(db.meta.patch, "1.0.1");
  assert.equal(db.meta.previousConfigId, "V3_1");
  assert.ok(get("char_4169_caledo") && get("char_4078_bdhkgt") && get("char_308_swire"));
  assert.equal(get("char_4221_ju"), undefined);
  assert.equal(get("char_455_nothin"), undefined);
  assert.deepEqual(get("char_4226_veen").states.elite.bonds, ["ursusShip"]);
  assert.ok(get("char_1038_whitw2").states.elite.bonds.includes("arcaneShip"));
  assert.ok(get("char_4009_irene").states.initial.bonds.includes("soloShip"));
  assert.equal(db.strategies.find(row => row.name === "复奏").hp, 18);
  const passbook = db.equipment.find(row => row.name === "定期存折");
  assert.ok(passbook.consumable);
  assert.ok(passbook.effects.some(row => Object.values(row.params).includes(1)));
  const boss = db.enemies.find(row => row.bossKey === "boss_1" && row.level === 0);
  assert.equal(boss.hpByMode.mode_multi_funny, 312048);
  assert.equal(boss.hpByMode.mode_multi_abyss, 6501000);
  assert.equal(db.enemies.some(row => row.name.includes("泰特斯")), false);
  assert.equal(db.tokens.enemy_9025_aclts.params["Bleeding.hp_ratio"], .15);
  assert.equal(db.tokens.enemy_9026_acltm.params["Bleeding.hp_ratio"], .15);
  assert.equal(db.tokens.enemy_9024_acsgnt.phases[0].panel.atk, 1500);
  assert.equal(db.tokens.enemy_9024_acsgnt.phases[0].panel.hp, 33000);
});

test("Yan applies 20% of attack as injury even against high defense, only at six members", () => {
  const member = db.operators.find(op => op.id === op.charId && op.states.elite.bonds.includes("yanShip") && op.profession === "狙击");
  const env = { enemy: { def: 100000 }, bonds: at("yanShip", 6, 20) };
  const result = run(member.id, { skill: "none" }, env);
  const injury = result.normal.rows.find(row => row.label.includes("炎 · 随机元素损伤"));
  close(injury.amount, result.normal.atk * .2);
  const disabled = run(member.id, { skill: "none" }, { ...env, bonds: at("yanShip", 5, 20) });
  assert.equal(disabled.normal.rows.some(row => row.type === "injury" && row.label.includes("炎")), false);
  const recovery = db.bonds.find(row => row.id === "yanShip").effects[1].params;
  close(recovery.ep_break_recover_speed_base + 20 * recovery.ep_break_recover_speed_per_stack, 1.1);
});

test("Kazimierz uses 55% true damage and Sargon has the updated no-source skill sands", () => {
  const member = db.operators.find(op => op.id === op.charId && op.states.elite.bonds.includes("kazimierzShip") && op.profession === "狙击");
  const kaz = run(member.id, { skill: "none" }, { bonds: at("kazimierzShip", 6, 20) });
  close(kaz.normal.rows.find(row => row.label.includes("卡西米尔")).amount, kaz.normal.atk * .55);
  const sand = run("char_127_estell", {}, { enemy: { def: 0, res: 0 }, analysisMode: "timeline",
    bonds: at("sargonShip", 6, 20), assumptions: { seconds: 50, sandContact: true } });
  const row = sand.timeline.log.find(event => event.event === EVENT.DAMAGE && event.note === "萨尔贡 · 开技流沙");
  assert.ok(row && row.amount >= 1200 + 20 * 8);
});

test("Siracusa stealth and snowstorm are replaced only by their matching six-member strategies", () => {
  const operator = "char_4037_demetr";
  const baseline = { bonds: at("siracusaShip", 6, 10) };
  const stealth = run(operator, { skill: "none" }, baseline);
  close(stealth.normal.rows.find(row => row.label === "叙拉古 · 隐匿真伤").amount, 5500 * .03);
  assert.equal(run(operator, { skill: "none" }, { ...baseline, assumptions: { snapshot: 46.1 } }).normal.rows
    .some(row => row.label === "叙拉古 · 隐匿真伤"), false);
  const tailor = run(operator, { skill: "none", normalFrames: 6 }, { ...baseline, strategy: "band_siracusa",
    analysisMode: "timeline", assumptions: { seconds: 20, tailorTypes: 5 } });
  assert.equal(tailor.normal.rows.some(row => row.label === "叙拉古 · 隐匿真伤"), false);
  assert.ok(tailor.timeline.log.some(row => row.note === "量体裁衣 · 异常爆发" && row.amount === 1520));
  const snow = { analysisMode: "timeline", bonds: at("kjeragShip", 6, 10),
    assumptions: { seconds: 40, deployAt: 5, covenantSummons: true } };
  const defaultSnow = run("char_206_gnosis", { skill: "none" }, snow);
  assert.ok(defaultSnow.timeline.log.some(row => row.note === "谢拉格 · 寒风" && row.t === 25));
  const summoned = run("char_206_gnosis", { skill: "none" }, { ...snow, strategy: "band_kjerag2" });
  assert.equal(summoned.timeline.log.some(row => row.note === "谢拉格 · 寒风"), false);
  assert.ok(summoned.timeline.log.some(row => row.event === EVENT.DAMAGE && row.note.includes("不眠雪山")));
});

test("Morphis is a Victoria DIY candidate at both tiers and uses the proper panel and preset module availability", () => {
  for (const tier of [5, 6]) {
    const id = "diy" + tier + ".char_4152_morphs";
    const op = get(id);
    assert.equal(op.candidate, true);
    assert.deepEqual(op.states.initial.bonds, ["victoriaShip"]);
    assert.equal(op.states.initial.panel.atk, 567);
    assert.equal(op.states.elite.panel.atk, 639);
    assert.equal(op.states.initial.skillLevel, 4);
    assert.equal(op.states.elite.skillLevel, 7);
    assert.equal(op.states.elite.moduleLevel, tier === 5 ? 1 : 3);
    assert.equal(op.states.elite.module, null);
    const current = run(id);
    assert.equal(current.ctx.source.id, "skchr_morphs_3");
    assert.equal(current.skill.frame.timing.frames, 48);
    assert.ok(current.cycleDps > 0);
  }
  assert.ok(base.operators.every(row => row.charId !== "char_4152_morphs"));
});

test("Morphis S1 consumes stars, preserves attack frames and applies module penetration only to owner damage", () => {
  const env = { enemy: { res: 30 }, assumptions: { morphStars: 5, kaltonWaltz: 15, kaltonStarting: 1, kaltonBlocked: true } };
  const result = morphis(1, env, { module: "uniequip_002_morphs", moduleRank: 3, skillFrames: 30 });
  const atk = 699;
  close(result.normal.hit, atk * 1.15 * .85);
  close(result.skill.hit, atk * 5 * 1.75 * .85);
  close(result.skill.dps, result.skill.hit);
  close(result.normal.composition.find(row => row.label === "卡尔顿").amount, 141 * .70);
  const timeline = morphis(1, { enemy: { res: 0 }, assumptions: { seconds: 30, morphStars: 5 }, analysisMode: "timeline" });
  const casts = timeline.timeline.log.filter(row => row.note === "群星高高挂" && row.event === EVENT.DAMAGE);
  close(casts[0].amount, 639 * 5 * 1.75);
  close(casts[1].amount, 639 * 5);
});

test("Morphis S2 separates normal attacks, nightmare threshold and sleep immunity", () => {
  const env = { enemy: { hp: 9000, res: 30 }, assumptions: { seconds: 58, kaltonStarting: 1 }, analysisMode: "timeline" };
  const result = morphis(2, env);
  assert.equal(result.skill.frame.timing.frames, 29);
  assert.ok(result.timeline.composition.some(row => row.label === "闹钟静悄悄 · 惊醒"));
  const immune = morphis(2, { ...env, enemy: { ...env.enemy, sleepImmune: true } });
  assert.equal(immune.timeline.composition.some(row => row.label === "闹钟静悄悄 · 惊醒"), false);
  const durable = morphis(2, { ...env, enemy: { ...env.enemy, hp: 1e6 } });
  assert.ok(durable.timeline.log.some(row => row.note === "噩梦"));
  assert.equal(durable.timeline.composition.some(row => row.label === "闹钟静悄悄 · 惊醒"), false);
});

test("Morphis S3 separates overlapping explosions from owner targets and card-summon damage", () => {
  const env = { enemy: { res: 30, targets: 3 }, assumptions: { morphCluster: true, kaltonContact: 2, seconds: 45 },
    analysisMode: "timeline" };
  const result = morphis(3, env);
  const attack = 639 * 2.3;
  close(result.skill.hit, attack * (2 + 1.05) * .7);
  close(result.skill.totalHit, attack * (2 * 2 + 1.05 * 4) * .7);
  assert.equal(result.timeline.firstCast, 7);
  assert.ok(result.timeline.log.filter(row => row.event === EVENT.DEPLOY && row.note === "卡尔顿" && row.t === 7).length >= 4);
  assert.ok(result.timeline.composition.some(row => row.label === "卡尔顿"));
  assert.ok(result.timeline.composition.some(row => row.label === "碰碰撞圆舞曲"));
  const independent = kaltonProfile(result.ctx);
  assert.equal(independent.atk, 141);
  assert.equal(independent.interval, 1);
});

test("Victoria changes an equipped Morphis but card damage still uses the separate summon panel", () => {
  const gear = ["chess_item_1_01_e_a"];
  const env = { enemy: { res: 30 }, assumptions: { kaltonStarting: 1 }, bonds: at("victoriaShip", 6, 100) };
  const normal = morphis(3, { ...env, bonds: {} }, { equipment: gear });
  const buffed = morphis(3, env, { equipment: gear });
  assert.ok(buffed.skill.hit > normal.skill.hit);
  close(buffed.normal.atk - normal.normal.atk, 639 * .4);
  close(buffed.skill.composition.find(row => row.label === "卡尔顿").amount,
    normal.skill.composition.find(row => row.label === "卡尔顿").amount);
});
