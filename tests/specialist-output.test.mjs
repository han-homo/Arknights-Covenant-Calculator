import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EVENT } from "../src/engine/rules.mjs";
import { calculate } from "../src/engine/timeline.mjs";

const db = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const codes = ["oblvns", "angel2", "hsgma2", "chyue", "angel", "clemnt"];
const roster = [...db.operators, ...db.customCandidates];
const context = { ...db, operators: roster };
const ids = Object.fromEntries(codes.map(code => [code, roster.find(op =>
  op.charId.endsWith("_" + code) && (op.id === op.charId || op.candidate && op.tier === 5)).id]));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + " != " + expected);
const report = (code, index, env = {}, config = {}) => calculate(context, {
  operator: ids[code], state: "elite", module: "none", skill: index == null ? "default" : "skchr_" + code + "_" + index, ...config,
}, { enemy: {}, ...env, assumptions: { fps: 30, ...env.assumptions } }, { trace: true });

test("11 current seasonal records cover all 18 skills at initial and elite skill ranks", () => {
  const operators = roster.filter(op => codes.includes(op.charId.split("_").at(-1)) && (op.id === op.charId || op.candidate));
  assert.equal(operators.length, 11);
  assert.equal(new Set(operators.flatMap(op => op.states.elite.skills.map(skill => skill.id))).size, 18);
  for (const op of operators) for (const state of ["initial", "elite"]) {
    const panel = op.states[state];
    assert.equal(panel.phase, 2);
    assert.equal(panel.actualLevel, state === "initial" ? 1 : 60);
    assert.equal(panel.skillLevel, state === "initial" ? 4 : 7);
    assert.equal(panel.module, null);
    const chosen = calculate(context, { operator: op.id, state, skill: "default" },
      { enemy: { def: 500, res: 25 }, assumptions: {} }, { fast: true });
    assert.equal(chosen.ctx.source.index, op.candidate ? 2 : 1);
    for (const skill of panel.skills) {
      const result = calculate(context, { operator: op.id, state, skill: skill.id, skillFrames: 30 },
        { enemy: { def: 500, res: 25 }, assumptions: { incomingEvery: 1 } }, { fast: true });
      assert.equal(result.status, "estimate");
      assert.ok(Number.isFinite(result.skill?.dps) && result.skill.dps > 0, op.id + "/" + skill.id);
      if (skill.id === "skchr_clemnt_3") assert.equal(result.cycleDps, null);
      else assert.ok(Number.isFinite(result.cycleDps) && result.cycleDps > 0, skill.id);
    }
  }
});

test("Exusiai Overloading Mode doubles the table cooldown modifier before rounding and mitigates five hits separately", () => {
  const levels = [
    ["initial", 437, 0.10, 38], ["elite", 505, 0.16, 530],
  ];
  for (const [state, atk, delta, defense] of levels) {
    const result = report("angel", 3, { enemy: { def: defense } }, { state });
    near(result.skill.frame.attrs.interval, 1 - delta);
    assert.equal(result.skill.frame.timing.frames, Math.round((1 - delta) * 3000 / 112));
    near(result.skill.hit, 5 * Math.max(atk * 1.06 * .05, atk * 1.06 - defense));
  }
  const result = report("angel", 3, { enemy: { def: 530 } });
  near(result.skill.hit, 5 * Math.max(505 * 1.06 * 0.05, 505 * 1.06 - 530));
});

test("Exusiai Y module stacks penetration on each damage packet and resets after the attack timeout", () => {
  const result = report("angel", 1, { enemy: { def: 575 }, analysisMode: "timeline",
    assumptions: { seconds: 12, aspdAdd: -200 } }, { module: "uniequip_003_angel", moduleRank: 3, normalFrames: 180 });
  const hits = result.timeline.log.filter(row => row.event === "damage");
  assert.equal(hits.length, 3);
  near(hits[0].amount, hits[1].amount);
  near(hits[1].amount, hits[2].amount);
  assert.equal(result.normal.frame.fx.pen.def, 250);
});

test("New Exusiai fires ten five-hit volleys, rolls five radio procs and uses delivery once", () => {
  const env = { enemy: { def: 450 }, assumptions: { seconds: 90, angel2Delivery: true }, analysisMode: "timeline" };
  const result = report("angel2", 3, env);
  const atk = 667 * (1 + 0.18 + 0.20);
  const volley = 5 * (atk * 1.35 - 450) + 5 * .25 * (atk * 1.5 - 450);
  near(result.skill.hit, volley);
  near(result.skill.damage, volley * 10 + atk * 2.5 - 450);
  near(result.steadySkill.damage, volley * 10);
  assert.equal(result.skill.frame.model.ammo, 10);
  assert.equal(result.timeline.log.filter(row => row.event === "damage" && row.note.includes("投递溅射")).length, 1);
  const stolen = report("angel2", 2, { assumptions: { angel2Steal: true } });
  assert.equal(stolen.skill.frame.model.ammo, 40);
  assert.equal(stolen.skill.frame.timing.frames, 11);
  assert.equal(report("angel2", 2).skill.frame.timing.frames, 18);
});

test("Hoshiguma physical baseline, arts skill hits, shield catch, counter and manual exit stay distinct", () => {
  const shield = report("hsgma2", 2, { enemy: { def: 500, res: 25, targets: 3 },
    assumptions: { hoshiShieldHits: 2, blocked: 2, seconds: 40 }, analysisMode: "timeline" });
  near(shield.normal.hit, 122);
  near(shield.skill.hit, 622 * .7 * .75 * 3);
  near(shield.skill.totalHit, shield.skill.hit * 2);
  near(shield.skill.damage, shield.skill.hit + 622 * 1.1 * .75 * 2);
  near(shield.skill.duration, Math.round((365 / 90 + .8) * 30) / 30);
  assert.ok(shield.timeline.composition.some(row => row.label.includes("飞盾")));
  const noBlock = report("hsgma2", 2, { assumptions: { blocked: 0 } });
  assert.equal(noBlock.skill.hit, 0);
  const counter = report("hsgma2", 1, { enemy: { res: 25 }, assumptions: { incomingEvery: 1, actorHpRatio: .3 } });
  near(counter.skill.frame.attrs.atk, 622 * 1.9);
  near(counter.skill.dps, counter.skill.hit / 1.6 + counter.skill.frame.attrs.atk * 1.3 * .75);
  const closed = report("hsgma2", 3, { assumptions: { hoshiCloseAt: 5, seconds: 70 }, analysisMode: "timeline" });
  assert.equal(closed.cycleDps, null);
  assert.equal(closed.timeline.casts, 1);
  near(closed.timeline.firstEnd - closed.timeline.firstCast, 16);
  const repeats = report("hsgma2", 3, { assumptions: { seconds: 130 }, analysisMode: "timeline" });
  assert.ok(repeats.timeline.casts >= 2);
});

test("Chongyue spends three charges on a charged S1 and gains the second hit and SP only after five S3 casts", () => {
  const single = report("chyue", 1);
  const charged = report("chyue", 1, { assumptions: { chargedSkill: true, seconds: 60 }, analysisMode: "timeline" });
  near(charged.startup, 3 * single.startup);
  near(charged.skill.hit, 3 * single.skill.hit);
  const result = report("chyue", 3, { assumptions: { seconds: 75 }, analysisMode: "timeline" });
  assert.equal(result.skill.dps, null);
  assert.equal(result.skill.frame.specs.hits, 1);
  assert.equal(result.steadySkill.frame.specs.hits, 2);
  const starts = result.timeline.log.filter(row => row.event === EVENT.SKILL_START);
  assert.ok(starts.length >= 6);
  assert.ok(starts[5].t - starts[4].t < starts[4].t - starts[3].t);
  assert.ok(result.cycleDps > result.normal.dps);
});

test("Sakiko resolves two physical and two arts notes and uses emission blocking and module penetration", () => {
  const enemy = { def: 500, res: 40 };
  const result = report("oblvns", 3, { enemy });
  const atk = 678 * 1.8;
  near(result.skill.hit, 2 * (atk - 500 * .88) + 2 * atk * (1 - .4 * .92));
  assert.deepEqual(result.skill.rows.map(row => row.type), ["physical", "physical", "arts", "arts"]);
  const ranged = report("oblvns", 3, { enemy, assumptions: { blocked: 0 } });
  near(ranged.skill.frame.specs.scale, 1.8 * .8);
  const module = report("oblvns", 3, { enemy, assumptions: { blocked: 0, sakikoNotes: 12 } },
    { module: "uniequip_002_oblvns", moduleRank: 3 });
  near(module.skill.frame.specs.scale, 1.8);
  near(module.skill.frame.fx.pen.defRate, .60);
  const organ = report("oblvns", 2, { assumptions: { sakikoFever: true, sakikoOrgan: true } });
  assert.equal(organ.skill.frame.specs.hits, 2);
  assert.equal(organ.skill.frame.specs.type, "arts");
  near(organ.cycleDps, organ.skill.dps);
});

test("Clemensia S2 waits for ferry travel, optionally ticks the vortex, and applies the seasonal water recovery trait", () => {
  const env = { enemy: { def: 500 }, analysisMode: "timeline", assumptions: { seconds: 25, clemVortexAt: 2.5 } };
  const result = report("clemnt", 2, env);
  const attacks = result.timeline.log.filter(row => row.event === "attack" && row.note === "风暴潮");
  near(attacks[0].t - result.timeline.firstCast, 1.5);
  assert.equal(result.skill.frame.timing.frames, 18);
  assert.ok(result.timeline.composition.some(row => row.label === "侵蚀爆发" && row.amount === 5000));
  assert.ok(result.timeline.composition.some(row => row.label === "风暴潮 · 漩涡"));
  const bond = { bonds: { egirShip: { count: 6, permanent: 100, temporary: 0 } } };
  near(report("clemnt", 2, bond).skill.frame.fx.waterRecovery, 1.1);
  near(report("clemnt", 2, bond, { state: "initial" }).skill.frame.fx.waterRecovery, 1.05);
});

test("Clemensia S3 counts ten corrosion-triggered rounds and emits delayed physical and elemental pulses", () => {
  const result = report("clemnt", 3, { enemy: { def: 0 }, assumptions: { seconds: 180 }, analysisMode: "timeline" });
  const shots = result.timeline.log.filter(row => row.event === "resource" && row.note.includes("剩余弹药"));
  assert.deepEqual(shots.slice(0, 10).map(row => row.amount), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  const pulses = result.timeline.log.filter(row => row.event === "damage" && row.note.includes("侵蚀齐射"));
  assert.equal(pulses.length > 6, true);
  near(pulses[0].t - shots[0].t, 1);
  near(pulses[2].t - shots[0].t, 2);
  const first = result.timeline.composition.filter(row => row.label.includes("侵蚀齐射"));
  assert.deepEqual(new Set(first.map(row => row.type)), new Set(["physical", "element"]));
  assert.ok(result.timeline.firstEnd > result.timeline.firstCast);
  assert.ok(result.cycleDps > 0);
});
