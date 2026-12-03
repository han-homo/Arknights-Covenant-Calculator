import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculate } from "../src/engine/timeline.mjs";
import { EVENT } from "../src/engine/rules.mjs";
import { applyLocalData } from "../src/ui/state.mjs";
import { skillProfile } from "../src/engine/profiles.mjs";

const db = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const fixtures = [
  ["bluep", 2, 1, 418, 504, 30],
  ["snhunt", 2, 2, 799, 931, 48],
  ["alga", 3, 2, 537, 614, 32],
  ["ebnhlz", 4, 2, 1134, 1310, 90],
  ["veen", 4, 3, 1142, 1320, 78],
  ["qiubai", 4, 3, 581, 672, 37],
  ["pepe", 5, 3, 1083, 1220, 54],
  ["sbell2", 5, 3, 718, 796, 60],
  ["svash2", 5, 3, 507, 581, 36],
  ["demetr", 5, 2, 490, 566, 21],
  ["siege2", 5, 3, 546, 632, 38],
  ["bgsnow", 5, 2, 674, 808, 48],
  ["blaze2", 6, 3, 556, 626, 48],
  ["whitw2", 6, 3, 287, 323, 39],
  ["mantra", 6, 3, 583, 657, 48],
];
const operators = Object.fromEntries(fixtures.map(([code]) => [code,
  db.operators.find(op => op.id === op.charId && op.id.endsWith("_" + code))]));
const scenario = { enemy: { def: 450, res: 30 }, assumptions: { fps: 30, seconds: 160 } };
const instant = new Set(["snhunt", "ebnhlz", "bgsnow"]);
const solve = (code, config = {}, env = {}) => calculate(db, { operator: operators[code].id, state: "elite",
  skill: "default", ...config }, { ...scenario, ...env, enemy: { ...scenario.enemy, ...env.enemy },
  assumptions: { ...scenario.assumptions, ...env.assumptions } }, { trace: true });
function close(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-7, actual + " expected " + expected);
}

test("15 current Sequence I named slots have both seasonal panels, preset skill ranks, and frame-aligned output", () => {
  for (const [code, tier, slot, baseInitial, baseElite, eliteFrames] of fixtures) {
    const op = operators[code];
    assert.equal(op.tier, tier, code);
    assert.equal(op.states.initial.panel.atk, baseInitial, code);
    assert.equal(op.states.elite.panel.atk, baseElite, code);
    for (const state of ["initial", "elite"]) {
      const raw = op.states[state];
      const result = solve(code, { state });
      const elite = state === "elite";
      assert.equal(raw.phase, tier === 2 && !elite ? 1 : 2, code);
      assert.equal(raw.actualLevel, tier === 2 ? elite ? 55 : 60 : elite ? 60 : 1, code);
      assert.equal(result.ctx.source.index, slot - 1, code);
      assert.equal(result.ctx.source.level, elite ? 7 : 4, code);
      assert.equal(result.ctx.modulePhase?.level ?? 0, elite ? tier === 6 ? 3 : 1 : 0, code);
      assert.equal(result.ctx.config.trust ?? 0, 0, code);
      assert.ok(raw.traits.length > 0 && op.source.includes("prts.wiki"), code);
      if (elite) assert.equal(result.normal.frame.timing.frames, code === "bluep" ? 27 : eliteFrames, code);
      assert.ok(result.normal.dps >= 0, code);
      assert.ok(result.skill?.damage > 0, code);
      assert.ok(Number.isFinite(result.cycleDps) && result.cycleDps > 0, code);
      assert.equal(result.skill.dps === null, instant.has(code), code);
      if (instant.has(code)) {
        const measured = solve(code, { state, skillFrames: 36 });
        close(measured.skill.dps, measured.skill.damage / (36 / 30));
        close(measured.cycleDps, result.cycleDps);
      }
    }
  }
});

test("supported seasonal alternate skills return damage, with permanent or instant window semantics", () => {
  let covered = 0;
  for (const code of Object.keys(operators)) {
    for (const source of operators[code].states.elite.skills.filter(source => skillProfile(source).kind !== "unavailable")) {
      const result = solve(code, { skill: source.id, skillFrames: skillProfile(source).kind === "instant" ? 30 : 0 },
        { enemy: { elite: true }, assumptions: { nearbyAllies: 4, blazeTerrain: true } });
      assert.ok(result.skill?.dps > 0 && result.cycleDps > 0, source.id);
      assert.ok(result.skill.damage > 0 || result.skill.duration === Infinity, source.id);
      covered++;
    }
  }
  assert.equal(covered, 40);
});

test("locally replaced specialist data without trusted talents shows a missing-data notice", () => {
  const op = operators.veen;
  const library = applyLocalData(db, { schema: 1, season: db.meta.id, operators: [op] });
  const result = calculate(library, { operator: op.id, state: "elite", skill: "default" }, scenario);
  assert.equal(result.status, "unavailable");
  assert.match(result.messages[0], /缺少专属特性/);
});

test("Veen accumulates energy without a valid target and spends ammo only on stocked releases", () => {
  const one = solve("veen", {}, { analysisMode: "timeline" });
  const resource = one.timeline.log.filter(item => item.event === "resource");
  assert.ok(resource.some(item => item.note === "储存能量"));
  const spending = resource.filter(item => item.note === "发射存能并扣除弹药");
  assert.ok(spending.length > 0);
  assert.ok(spending[0].amount > 0);
  const firstCycleSpend = spending.filter(item => item.t <= one.timeline.firstEnd);
  assert.ok(firstCycleSpend.reduce((sum, item) => sum + item.amount, 0) >= 21);
  assert.ok(one.timeline.log.some(item => item.note === "战争技艺" && item.event === EVENT.DAMAGE));
  assert.ok(!one.timeline.log.some(item => item.note.includes("弹射") && item.event === EVENT.DAMAGE));

  const many = solve("veen", {}, { analysisMode: "timeline", enemy: { targets: 24 } });
  assert.equal(many.timeline.firstEnd, null);
  assert.equal(many.skill.dps, null);
  assert.equal(many.cycleDps, null);
  assert.ok(many.cumulative > 0);
});

test("Bellone applies each DEF reduction before its own packet and recomputes the module speed threshold", () => {
  const full = solve("demetr");
  assert.equal(full.skill.frame.timing.frames, 14);
  const physical = full.skill.rows.filter(row => row.type === "physical");
  close(physical[0].defense, 450 * 0.93);
  close(physical[7].defense, 450 * (1 - 0.07 * 8));
  close(full.skill.hit, 616 * 1.7 - 450 * 0.93);
  const low = solve("demetr", {}, { assumptions: { actorHpRatio: 0.5, targetHpRatio: 0.2 } });
  assert.equal(low.skill.frame.timing.frames, 15);
  close(low.skill.hit, (616 * 1.7 - 450 * 0.93) * 1.28);
  const live = solve("demetr", {}, { analysisMode: "timeline" });
  const firstHits = live.timeline.log.filter(entry => entry.event === EVENT.DAMAGE && entry.note === "普通攻击");
  close(firstHits[0].amount, 616 - 450 * 0.93);
  close(firstHits[4].amount, 616 - 450 * 0.65);
});

test("Blaze S3 has a 9-frame interval and burn exposure feeds its own ammo and separate element packets", () => {
  const baseline = solve("blaze2", {}, { analysisMode: "timeline" });
  assert.equal(baseline.skill.frame.timing.frames, 9);
  close(baseline.skill.damage, 21 * (626 + 82) * 1.85 * 0.7);
  const burn = solve("blaze2", {}, { analysisMode: "timeline", assumptions: { burnBreakAt: 20 } });
  close(burn.timeline.firstEnd - baseline.timeline.firstEnd, 0.6);
  assert.ok(burn.timeline.log.some(item => item.note === "灼燃爆发 · 补弹"));
  assert.ok(burn.composition.some(row => row.type === "element" && row.label.includes("灼燃附伤")));
  const staticBurn = solve("blaze2", {}, { enemy: { status: "burn" } });
  close(staticBurn.skill.hit, (626 + 82) * 1.85 * (0.9 + 0.7) * 1.1);
});

test("Snow Hunter uses a full magazine, distinct reload intervals and just one animal hit per skill", () => {
  const moving = solve("snhunt", {}, { analysisMode: "timeline" });
  close(moving.skill.damage, 3 * (981 * 1.8 - 450));
  close(moving.normal.dps, (981 * 1.2 - 450) * 2 / (48 / 30 * 3));
  const reloads = moving.timeline.log.filter(row => row.note === "装填");
  assert.ok(reloads.length > 0 && reloads[0].amount === 2);
  const still = solve("snhunt", {}, { assumptions: { stillTarget: true } });
  close(still.skill.damage, 2 * (981 * 2.1 - 450) + (981 * 1.8 - 450));
});

test("Black Key uses capped trap count and separate necrosis packets", () => {
  const result = solve("ebnhlz", {}, { assumptions: { initialEnergy: 3, trapHits: 5 } });
  close(result.skill.damage, 4 * 1386 * 2 * 0.7);
  close(result.steadySkill.damage, 1386 * 2 * 0.7);
  assert.equal(result.skill.rows.filter(row => row.type === "injury").length, 4);
  const immune = solve("ebnhlz", {}, { enemy: { airborne: true } });
  assert.equal(immune.skill.damage, 0);
  const closeTempo = solve("ebnhlz", { skill: "skchr_ebnhlz_1" });
  assert.equal(closeTempo.skill.frame.timing.frames, 18);
});

test("Pozyomka's three hits mitigate separately and optional Typewriter uses its own attack panel", () => {
  const result = solve("bgsnow");
  close(result.skill.damage, 3 * (888 * 2 - 450));
  assert.equal(result.skill.rows.filter(row => row.label === "点题 · 持续伤害").length, 2);
  const writer = solve("bgsnow", {}, { analysisMode: "timeline", assumptions: { seasonToken: true, writerAdjacent: true } });
  assert.ok(writer.skill.damage > result.skill.damage);
  assert.ok(writer.timeline.log.some(entry => entry.event === EVENT.DEPLOY && entry.note.includes("打字机")));
  assert.ok(writer.timeline.composition.some(entry => entry.label.includes("打字机")));
});

test("Vina and Silver-Saint Enya keep true damage, RES bypass, and token clocks separate", () => {
  const vina = solve("siege2");
  close(vina.skill.hit, 660 * 2.6);
  assert.equal(vina.skill.frame.timing.frames, 30);
  assert.equal(vina.skill.rows[0].type, "true");
  const lion = solve("siege2", {}, { assumptions: { seasonToken: true } });
  close(lion.skill.damage - vina.skill.damage, 25 * 660 * 0.05 + 10 * 475);

  const snow = solve("sbell2");
  assert.equal(snow.normal.dps, 0);
  assert.equal(snow.skill.frame.timing.frames, 46);
  close(snow.skill.hit, 846 * 1.7 * 2.1 * 0.8 * 1.03);
  const frozen = solve("sbell2", {}, { analysisMode: "timeline", assumptions: { incomingEvery: 1 } });
  assert.ok(frozen.timeline.firstCast < frozen.startup);
});

test("Mantra overflow waves, Pepe buildup and Lappland's non-stacking aura remain separate", () => {
  const mantra = solve("mantra", {}, { enemy: { targets: 2 },
    assumptions: { mantraEntrance: true, teamCasts: 1 } });
  const unprimed = solve("mantra", {}, { enemy: { targets: 2 } });
  close(mantra.skill.damage - unprimed.skill.damage, 6 * 744 * 3.1 * 1.45);

  const pepe = solve("pepe", {}, { enemy: { targets: 3 } });
  assert.equal(pepe.skill.frame.timing.frames, 60);
  assert.ok(pepe.skill.rows.filter(row => row.label === "时光震荡").at(-1).power > pepe.skill.rows[0].power);
  const lappland = solve("whitw2", {}, { enemy: { targets: 2 },
    assumptions: { summonOverlap: true } });
  const aura = lappland.skill.composition.find(row => row.label.includes("光环"));
  close(aura.amount, 356 * 1.6 * 0.7 * 38 / 40);
});
