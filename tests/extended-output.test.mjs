import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { additionalOperators } from "../src/engine/extended-output.mjs";
import { EVENT } from "../src/engine/rules.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { defaultState, cleanUI } from "../src/ui/state.mjs";

const db = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const named = db.operators.filter(op => op.id === op.charId);
const environment = { enemy: { def: 500, res: 30, weight: 2 }, assumptions: { seconds: 150 } };
function solve(code, config = {}, scenario = {}) {
  const op = named.find(row => row.id.endsWith("_" + code));
  return calculate(db, { operator: op.id, state: "elite", skill: "default", ...config }, {
    ...environment, ...scenario, enemy: { ...environment.enemy, ...scenario.enemy },
    assumptions: { ...environment.assumptions, ...scenario.assumptions },
  }, { trace: true });
}
const near = (actual, expected) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-7,
  `${actual} ≈ ${expected}`);

test("default Agile covers non-members only while the covenant is active", () => {
  const setup = defaultState();
  assert.equal(setup.env.assumptions.agileNear, 1);
  const saved = { ...setup, env: { ...setup.env, assumptions: { ...setup.env.assumptions, agileNear: 0 } } };
  assert.equal(cleanUI(saved, db).env.assumptions.agileNear, 0);
  const disabled = solve("swllow", {}, { bonds: { skillfulShip: { count: 1, permanent: 100 } } });
  const nearby = solve("swllow", {}, { bonds: { skillfulShip: { count: 2, permanent: 20 } } });
  near(nearby.normal.aspd - disabled.normal.aspd, 30);
  const outside = solve("swllow", {}, { bonds: { skillfulShip: { count: 2, permanent: 20 } }, assumptions: { agileNear: 0 } });
  near(outside.normal.aspd, disabled.normal.aspd);
  const distant = count => solve("swllow", {}, { bonds: { skillfulShip: { count: 2, permanent: count } }, assumptions: { agileNear: 2 } });
  near(distant(39).normal.aspd, disabled.normal.aspd);
  near(distant(40).normal.aspd - disabled.normal.aspd, 50);
});

test("15 additional seasonal presets yield their primary and cycle output in both states", () => {
  assert.equal(additionalOperators.size, 15);
  for (const code of additionalOperators) {
    for (const state of ["initial", "elite"]) {
      const result = solve(code, { state });
      assert.equal(result.ctx.source.index, result.ctx.state.defaultSkill, `${code}/${state}`);
      assert.equal(result.ctx.source.level, state === "initial" ? 4 : 7, code);
      assert.ok(result.skill?.damage > 0, `${code}/${state}`);
      assert.ok(result.cycleDps > 0, `${code}/${state}`);
      if (code === "gnosis") assert.equal(result.skill.dps, null);
      else assert.ok(result.skill.dps > 0, `${code}/${state}`);
    }
  }
});

test("Angelina's S2 has a final interval multiplier and stops attacking while preparing", () => {
  const view = solve("aglina", { skill: "skchr_aglina_2" });
  near(view.skill.frame.attrs.interval, 1.9 * 0.15);
  assert.equal(view.skill.frame.timing.frames, 8);
  assert.equal(view.normal.dps, 0);
  assert.equal(view.skill.impacts, 98);
  const multiple = solve("aglina", {}, { enemy: { targets: 8 } });
  near(multiple.skill.totalDamage, multiple.skill.damage * 5);
});

test("Gnosis charges twice the SP and freezes before damage on a charged cast", () => {
  const normal = solve("gnosis");
  const charged = solve("gnosis", { skillFrames: 30 }, { assumptions: { chargedSkill: true }, analysisMode: "timeline" });
  near(normal.skill.hit, 444 * 1.6 * 0.7 * 1.25);
  near(charged.skill.hit, 444 * 1.6 * 0.85 * 1.5);
  near(charged.skill.dps, charged.skill.hit);
  assert.equal(normal.recharge, 7);
  assert.equal(charged.recharge, 14);
  assert.equal(charged.timeline.firstCast, 14);
  const immune = solve("gnosis", {}, { enemy: { frozenImmune: true }, assumptions: { chargedSkill: true } });
  near(immune.skill.hit, normal.skill.hit);
});

test("Viviana uses two strikes and 15 seconds on first cast, three and 25 thereafter", () => {
  const result = solve("vvana", {}, { enemy: { elite: true } });
  assert.equal(result.skill.frame.timing.frames, 53);
  assert.equal(result.skill.duration, 15);
  assert.equal(result.steadySkill.duration, 25);
  near(result.skill.hit, 2 * 635 * 1.75 * 0.7 * 1.16);
  near(result.steadySkill.hit, result.skill.hit * 1.5);
});

test("Vulpisfoglia's attack gaps grow as her skill speed decays", () => {
  const result = solve("vulpis", {}, { analysisMode: "timeline", assumptions: { seconds: 24 } });
  const attacks = result.timeline.log.filter(item => item.event === EVENT.ATTACK && item.note === result.ctx.source.name);
  assert.ok(attacks.length > 8);
  assert.equal(result.skill.frame.timing.frames, 12);
  assert.ok(attacks.at(-1).frame - attacks.at(-2).frame > attacks[1].frame - attacks[0].frame);
});

test("Ju's weight damage and Irene's physical penetration settle per packet", () => {
  const heavy = solve("ju", {}, { enemy: { weight: 3 } });
  const light = solve("ju", {}, { enemy: { weight: 2 } });
  near(heavy.skill.hit - light.skill.hit, 978 * 1.75 * 0.15);
  const falling = solve("ju", {}, { enemy: { weight: 3 }, assumptions: { targetHpRatio: 0.49 }, analysisMode: "timeline" });
  near(falling.skill.damage - heavy.skill.damage, 978 * 1.75 * 1.15 - 500);
  assert.equal(falling.timeline.log.filter(row => row.event === EVENT.DAMAGE && row.note.includes("低血追击")).length, 1);
  const irene = solve("irene", {}, { enemy: { weight: 3 } });
  assert.equal(irene.skill.duration, 3);
  assert.equal(irene.skill.frame.model.sequence.length, 11);
  const bomb = irene.skill.rows.find(row => row.label.includes("轰击"));
  near(bomb.defense, (500 - 70) / 2);
  const grounded = solve("irene", {}, { enemy: { levitateImmune: true } });
  assert.ok(grounded.skill.damage < irene.skill.damage);
});

test("Hoederer's marked damage ticks independently of armor and his attack scaling", () => {
  const result = solve("hodrer", {}, { analysisMode: "timeline", assumptions: { seconds: 102 } });
  const ticks = result.timeline.log.filter(row => row.event === EVENT.DAMAGE && row.note === "死境硝烟 · 真伤");
  assert.equal(ticks.length, 69);
  assert.ok(ticks.every(row => row.amount === 200));
  assert.equal(result.skill.rows.filter(row => row.label === "死境硝烟 · 真伤").length, 69);
});
