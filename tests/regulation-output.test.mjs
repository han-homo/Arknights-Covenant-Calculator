import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calculate } from "../src/engine/timeline.mjs";
import { cleanUI, defaultState } from "../src/ui/state.mjs";

const base = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const db = { ...base, operators: [...base.operators, ...base.customCandidates] };
const ids = { blkkgt: "char_4116_blkkgt", leizi2: "diy6.char_1043_leizi2", aglna2: "diy6.char_1015_aglna2" };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + " != " + expected);
const run = (code, rank, env = {}, config = {}) => calculate(db, {
  operator: ids[code], state: "elite", module: "none", skill: rank ? "skchr_" + code + "_" + rank : "none", ...config,
}, { enemy: { def: 400, res: 25, weight: 4 }, ...env }, { trace: true });
const eventDamage = (result, name) => result.timeline.log.filter(e => e.event === "damage" && e.note === name);

test("the 20 Hz leader mode is the default; legacy frame overrides migrate as elapsed seconds", () => {
  const old = defaultState();
  delete old.env.assumptions.fps;
  old.env.assumptions.silverHitFrames = 36;
  old.config.normalFrames = 30;
  old.config.skillFrames = 24;
  old.compare.rows[0].config.normalFrames = 60;
  const migrated = cleanUI(old, db);
  assert.equal(migrated.env.assumptions.fps, 20);
  assert.equal(migrated.env.assumptions.silverHitFrames, 24);
  assert.equal(migrated.config.normalFrames, 20);
  assert.equal(migrated.config.skillFrames, 16);
  assert.equal(migrated.compare.rows[0].config.normalFrames, 40);
  assert.equal(cleanUI(migrated, db).config.normalFrames, 20);
});

test("Degenbrecher rolls Tremble and penetration per hit, and S1 uses two physical hits", () => {
  const normal = run("blkkgt", 1);
  const atk = 588, def = 400;
  const crit = atk * 1.6 - def * .75;
  const direct = atk - def;
  const penetrated = atk - def * .75;
  close(normal.normal.hit, 2 * .1 * crit + (1 + .9) * .9 * direct + .09 * penetrated);
  assert.equal(normal.normal.frame.timing.frames, 26);
  assert.equal(normal.skill.frame.model.hits, 2);
  assert.equal(run("blkkgt", 1, { enemy: { airborne: true } }).skill.damage, 0);
});

test("Degenbrecher S2 gives the blocked enemy three hits and the other enemy two", () => {
  const result = run("blkkgt", 2, { analysisMode: "timeline", enemy: { targets: 2, def: 400 },
    assumptions: { blocked: 1, seconds: 12, hitGap: .05 } }, { skillFrames: 8 });
  const segment = 588 * 2.8 * 1.6 - 300;
  close(result.skill.hit, 3 * segment);
  close(result.skill.totalHit, 5 * segment);
  close(result.skill.dps, 3 * segment / .4);
  assert.equal(eventDamage(result, "无声的嘲笑").length, 5);
  assert.equal(run("blkkgt", 2).skill.dps, null);
  const initial = run("blkkgt", 2, {}, { state: "initial" });
  close(initial.skill.hit, 3 * (495 * 2.5 * 1.6 - 300));
});

test("Degenbrecher S3 has ten cadence hits, one separate finisher and verified module effects", () => {
  const result = run("blkkgt", 3, { analysisMode: "timeline", enemy: { def: 400, airborne: true },
    assumptions: { degenFinalDelay: .45, seconds: 26 } }, { module: "uniequip_002_blkkgt", moduleRank: 3 });
  assert.equal(result.skill.frame.timing.frames, 6);
  const slashes = eventDamage(result, "归于宁静");
  const [finish] = eventDamage(result, "归于宁静 · 终结斩击");
  assert.equal(slashes.length, 10);
  assert.equal(slashes[1].frame - slashes[0].frame, 6);
  assert.equal(finish.frame - slashes.at(-1).frame, 9);
  close(finish.amount, (result.skill.atk * 3 * 1.7 - 300) * 1.1);
  close(result.timeline.firstActiveDamage, result.skill.damage);
  const contract = run("blkkgt", 1, {}, { module: "uniequip_003_blkkgt", moduleRank: 3 });
  assert.equal(contract.normal.frame.fx.pen.def, 70);
  assert.equal(contract.normal.frame.fx.degen.pen, .33);
  assert.equal(contract.normal.frame.fx.degen.marked, true);
});

test("Leizi keeps standalone arts lightning while idle and separates all three skill profiles", () => {
  const idle = run("leizi2", 0, { analysisMode: "timeline", assumptions: { seconds: 50, seed: 17 } });
  close(idle.normal.dps, 342 * .75 / 10 / 1.05);
  assert.equal(idle.normal.hit, 0);
  const bolts = eventDamage(idle, "明断");
  assert.ok(bolts.length >= 3);
  for (const row of bolts) assert.equal(row.frame % 21, 0);
  for (let i = 1; i < bolts.length; i++) assert.ok(bolts[i].frame - bolts[i - 1].frame >= 8 * 21);
  const skill1 = run("leizi2", 1, { assumptions: { leiziDirections: 3 } });
  const scale = 1.07;
  close(skill1.skill.hit, 3 * (342 * 3 * scale - 400) + 342 * scale * .75);
  const skill2 = run("leizi2", 2, { assumptions: { leiziTiles: 5 } });
  assert.equal(skill2.skill.frame.timing.frames, 24);
  assert.ok(skill2.skill.rows.filter(row => row.label === "正霆摄威").at(-1).power > skill2.skill.rows[0].power);
  const module = run("leizi2", 0, {}, { module: "uniequip_002_leizi2", moduleRank: 1 });
  close(module.normal.atk, (342 + module.ctx.modulePhase.stats.atk) * 2);
});

test("Leizi S3 solves geometry and optional electric hits separately from the physical attack", () => {
  const env = { enemy: { def: 400, res: 25, targets: 3 }, assumptions: {
    leiziCurrentHits: 2, splashPositions: "0,0 / 1.5,0 / 2,0", seconds: 46,
  } };
  const ground = run("leizi2", 3, env);
  const physical = ground.skill.atk * 2.4 * 1.07 - 400;
  const current = ground.skill.atk * .56 * 1.07 * .75;
  close(ground.skill.hit, physical + 2 * current);
  close(ground.skill.totalHit, 2 * (physical + 2 * current));
  assert.equal(ground.skill.frame.timing.frames, 58);
  const live = run("leizi2", 3, { ...env, analysisMode: "timeline" });
  assert.ok(eventDamage(live, "天地通明 · 电流").length > 0);
  const repeats = run("leizi2", 3, { ...env, assumptions: { ...env.assumptions, leiziCurrentRepeats: 2 } });
  close(repeats.skill.hit, physical + 4 * current);
  const air = run("leizi2", 3, { ...env, enemy: { ...env.enemy, airborne: true } });
  close(air.skill.hit, physical);
});

test("Angelina applies weight loss and arts bonus after physical mitigation, with a 56-second deployment passive", () => {
  const result = run("aglna2", 1);
  close(result.normal.hit, 739 - 400 + 739 * .25 * .75);
  close(result.skill.atk, 739 * (1 + 1 + .13));
  close(result.skill.hit, result.skill.atk - 400 + result.skill.atk * .35 * .75);
  assert.equal(result.skill.duration, 56);
  assert.equal(result.skill.frame.timing.frames, 30);
  const heavier = run("aglna2", 1, { enemy: { def: 400, res: 25, weight: 5 } });
  close(heavier.skill.hit, result.skill.atk - 400 + result.skill.atk * .25 * .75);
});

test("Angelina S2 separates the 50-frame chant and the skill's two arts damage packets", () => {
  const result = run("aglna2", 2, { analysisMode: "timeline", enemy: { res: 25, weight: 4 },
    assumptions: { seconds: 70 } });
  close(result.timeline.firstCast, 11.5);
  close(result.timeline.firstEnd, 33.5);
  assert.equal(result.skill.frame.timing.frames, 14);
  close(result.skill.hit, result.skill.atk * (1 + .35) * .75);
  assert.equal(result.cycleDps < result.skill.dps, true);
  assert.equal(result.timeline.log.some(row => row.event === "attack" && row.t >= 9 && row.t < 11.5), false);
});

test("Angelina S3 consumes one round per attack cycle and reserves its extra target for air", () => {
  const env = { analysisMode: "timeline", enemy: { def: 400, res: 25, weight: 4, targets: 4 }, assumptions: { seconds: 60 } };
  const ground = run("aglna2", 3, env);
  const flying = run("aglna2", 3, { ...env, enemy: { ...env.enemy, airborne: true } });
  close(ground.skill.totalHit, ground.skill.hit * 3);
  close(flying.skill.totalHit, flying.skill.hit * 4);
  assert.equal(ground.skill.impacts, 31);
  assert.equal(ground.timeline.firstEnd - ground.timeline.firstCast, 45);
  assert.equal(eventDamage(ground, "酸橙的心事").length, 31 * 3);
  close(ground.timeline.firstActiveTotal, ground.skill.totalDamage);
});
