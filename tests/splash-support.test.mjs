import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSplashVolley } from "../src/engine/splash.mjs";
import { combatFrame, packetsForAttack } from "../src/engine/operators.mjs";
import { damagePacket, normalizeEnemy } from "../src/engine/rules.mjs";
import { staticHits } from "../src/engine/static.mjs";
import { calculate } from "../src/engine/timeline.mjs";

const base = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const db = { ...base, operators: [...base.operators, ...base.customCandidates] };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + " != " + expected);
const run = (operator, skill, env, config) => calculate(db, { operator, skill, state: "elite", module: "none", ...config },
  env, { trace: true });
const wisdel = (env, config) => run("diy5.char_1035_wisdel", "skchr_wisdel_2", env, config);
const morphis = env => run("diy6.char_4152_morphs", "skchr_morphs_3", env);
const damage = (frame, scale) => damagePacket({ type: "physical", atk: frame.attrs.atk, scale }, frame.enemy).amount;

test("Wisdel S2 resolves colliding grenades, aftershocks and independent residual blasts at their own radii", () => {
  const result = wisdel({ enemy: { targets: 5, def: 450 },
    assumptions: { splashPositions: "0,0 / 0.8,0 / 1.6,0 / 2.6,0 / 5,0" } });
  const frame = result.skill.frame;
  const talent = frame.ctx.talents[0].params;
  const main = damage(frame, talent["attack@main_atk_scale"]) + damage(frame, talent["attack@main_atk_scale"] * .5);
  const splash = damage(frame, 1) + damage(frame, .5);
  const residue = damage(frame, talent["attack@bomb_atk_scale"]) * talent["attack@prob"];
  const hits = staticHits(frame);
  assert.deepEqual(hits.targetHits, [2, 3, 2, 0, 0]);
  close(hits.hit, main + splash + 5 * residue);
  close(hits.totalHit, 3 * main + 4 * splash + 19 * residue);
  const enlarged = wisdel({ enemy: { targets: 5, def: 450 },
    assumptions: { splashPositions: "0,0 / 0.8,0 / 1.6,0 / 2.6,0 / 5,0", splashCollision: .12 } });
  assert.deepEqual(staticHits(enlarged.skill.frame).targetHits, [2, 3, 2, 1, 0]);
  assert.equal(result.skill.hitPhases.length, 2);
});

test("Wisdel S2 overload can repeat a target and weights four individual mitigated shots", () => {
  for (const state of ["initial", "elite"]) {
    const result = wisdel({ enemy: { targets: 5, def: 610 }, assumptions: { splashLayout: "spread" } }, { state });
    const first = result.skill.frame;
    const frame = combatFrame(result.ctx, first.ctx.rt, first.ctx.time + 12.5, true);
    const info = packetsForAttack(frame);
    const plan = buildSplashVolley(frame, info, [0, 1, 2, 3, 4], { random: () => .24 });
    assert.deepEqual(plan.centers, [1, 1, 1, 1]);
    assert.equal(plan.receivers.get(1).length, 8);
    assert.equal(plan.receivers.get(0).length, 0);
    const s = state === "elite" ? .70 : .65;
    const p = frame.ctx.talents[0].params;
    const directPower = s * (p["attack@main_atk_scale"] ?? 1);
    const shot = damage(frame, directPower) + damage(frame, directPower * .5) +
      damage(frame, p["attack@bomb_atk_scale"]) * p["attack@prob"];
    close(result.skill.hitPhases[1].hit, 4 * shot / 5);
    close(result.skill.hitPhases[1].total, 4 * shot);
  }
});

test("Wisdel S2 front phase hits distinct main targets together and reports the delayed aftershocks", () => {
  const result = wisdel({ analysisMode: "timeline", enemy: { targets: 3 }, assumptions: {
    splashLayout: "spread", hitGap: 1 / 30, seconds: 29,
  } });
  const { firstCast, firstActiveHit, log } = result.timeline;
  const firstAttack = log.find(e => e.event === "attack" && e.note === "饱和复仇" && e.t >= firstCast);
  const grenades = log.filter(e => e.event === "damage" && e.note === "饱和复仇" && e.frame === firstAttack.frame);
  assert.equal(grenades.length, 3);
  assert.ok(grenades.every(e => e.frame === grenades[0].frame));
  const aftershocks = log.filter(e => e.event === "damage" && e.note === "维什戴尔 · 余震" &&
    e.frame === grenades[0].frame + 1);
  assert.equal(aftershocks.length, 3);
  assert.ok(firstActiveHit >= grenades[0].amount + aftershocks[0].amount);
});

test("Morphis S3 gives each direct target one primary hit and each neighbor one splash per nearby primary", () => {
  const env = { enemy: { res: 30, targets: 4 }, assumptions: {
    splashPositions: "0,0 / 1.2,0 / .6,1 / 2.5,0", kaltonContact: 0, seconds: 40,
  } };
  const result = morphis(env);
  const frame = result.skill.frame;
  const direct = frame.attrs.atk * 2 * .7;
  const splash = frame.attrs.atk * 1.05 * .7;
  const hits = staticHits(frame);
  assert.deepEqual(hits.targetHits, [2, 2, 2, 1]);
  close(hits.hit, direct + splash);
  close(hits.totalHit, 2 * direct + 5 * splash);
  const simulated = morphis({ ...env, analysisMode: "timeline" }).timeline;
  close(simulated.firstActiveHit, hits.hit);
  close(simulated.firstTotalHit, hits.totalHit);
  const malformed = morphis({ ...env, assumptions: { splashPositions: "0,0" } });
  assert.ok(malformed.messages.some(message => message.includes("坐标数量")));
});

test("Calcification is an independent arts damage scale and SilverAsh competes with generic Fragile", () => {
  const enemy = normalizeEnemy({ def: 300, res: 20, frail: .3 });
  const fx = { artsTakenScale: 1.4, supportFrail: .25, typeFrail: { arts: .1 } };
  close(damagePacket({ type: "arts", atk: 1000 }, enemy, fx).amount, 800 * 1.4 * 1.3 * 1.1);
  close(damagePacket({ type: "physical", atk: 1000, weak: true }, enemy, fx).amount, 800 * 1.4 * 1.3 * 1.1);
  close(damagePacket({ type: "physical", atk: 1000 }, enemy, fx).amount, 700 * 1.3);
  close(damagePacket({ type: "true", atk: 1000 }, enemy, fx).amount, 1000 * 1.3);
  for (const type of ["element", "injury"]) close(damagePacket({ type, atk: 1000 }, enemy, fx).amount, 1000);
  close(damagePacket({ type: "arts", atk: 1000, loss: true }, enemy, fx).amount, 800);
});

test("Amplification follows each target's coverage, includes independent arts hits and expires at the skill boundary", () => {
  const setup = { enemy: { res: 20, targets: 3 }, assumptions: {
    splashLayout: "cluster", kaltonContact: 0, snapshot: 3,
  } };
  const base = morphis(setup);
  const both = morphis({ ...setup, assumptions: { ...setup.assumptions,
    sariaLevel: 4, sariaStart: 2, sariaTargets: 1, silverState: "elite", silverTargets: 2 } });
  const [a, b, c] = [both.skill.hit, both.skill.totalHit, base.skill.hit];
  close(a, c * 1.3 * 1.25);
  close(b, base.skill.totalHit - 2 * c + c * 1.25 + a);
  const summonEnv = { enemy: { res: 20 }, assumptions: { kaltonStarting: 1, kaltonContact: 1, snapshot: 17.9 } };
  const single = morphis(summonEnv);
  const boosted = morphis({ ...summonEnv, assumptions: { ...summonEnv.assumptions, sariaLevel: 4, sariaStart: 2 } });
  close(boosted.normal.dps, single.normal.dps * 1.3);
  const expired = morphis({ ...summonEnv, assumptions: { ...summonEnv.assumptions, sariaLevel: 4, sariaStart: 2, snapshot: 18 } });
  close(expired.normal.dps, single.normal.dps);
});

test("SilverAsh S3 refreshes a two-second window only on the configured hit frames, including after the cast ends", () => {
  const result = run("char_180_amgoat", "none", { analysisMode: "timeline", enemy: { res: 20 }, assumptions: {
    seconds: 50, silverState: "initial", silverFirstHit: 1, silverHitFrames: 92, sariaLevel: 7,
  } }, { normalFrames: 30 });
  const regular = result.normal.atk * .8;
  const hits = result.timeline.log.filter(e => e.note === "普通攻击" && e.event === "damage");
  close(hits.find(e => e.t === 0).amount, regular * 1.4);
  close(hits.find(e => e.t === 1).amount, regular * 1.4 * 1.2);
  close(hits.find(e => e.t === 3).amount, regular * 1.4);
  close(hits.find(e => e.t === 22).amount, regular);
  const final = run("char_180_amgoat", "none", { analysisMode: "timeline", enemy: { res: 20 }, assumptions: {
    seconds: 50, silverState: "elite", silverFirstHit: 47.5, silverHitFrames: 36,
  } }, { normalFrames: 30 });
  const amountAt = t => final.timeline.log.find(e => e.note === "普通攻击" && e.event === "damage" && e.t === t).amount;
  close(amountAt(47), regular);
  close(amountAt(48), regular * 1.25);
  close(amountAt(49), regular * 1.25);
  close(amountAt(50), regular);
});
