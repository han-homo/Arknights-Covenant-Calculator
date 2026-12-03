import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calculate } from "../src/engine/timeline.mjs";
import { cleanUI, defaultState } from "../src/ui/state.mjs";

const data = JSON.parse(readFileSync(new URL("../data/season.json", import.meta.url), "utf8"));
const db = { ...data, operators: [...data.operators, ...data.customCandidates] };
const priorityIds = [
  "char_618_acrbot", "char_4133_logos", "diy5.char_1035_wisdel", "char_180_amgoat",
  "char_332_archet", "char_4247_oxi", "char_4064_mlynar", "diy5.char_1050_chen3",
  "diy6.char_1035_wisdel", "diy6.char_1050_chen3",
];

function run(operator, skill, options = {}) {
  const config = { operator, skill: skill ? "skchr_" + skill : "default", state: "elite", ...options.config };
  const env = { analysisMode: "static", ...options,
    assumptions: { fps: 30, seconds: 150, ...options.assumptions }, enemy: { def: 0, res: 0, ...options.enemy } };
  return calculate(db, config, env, { trace: true });
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + " ≠ " + expected);
const roundLog = (report, source, event = "damage") => report.timeline.log.filter(e => e.note === source &&
  e.event === event && e.t >= report.timeline.firstCast && e.t <= report.timeline.firstEnd);

test("all 22 priority skills return both DPS metrics in both seasonal states", () => {
  let count = 0;
  for (const state of ["initial", "elite"]) {
    for (const operator of priorityIds) {
      const entry = db.operators.find(item => item.id === operator);
      for (const { id } of entry.states[state].skills) {
        const result = run(operator, null, { config: { state, skill: id }, enemy: { def: 500, res: 25 } });
        assert.notEqual(result.status, "unavailable", state + " " + id);
        assert.ok(Number.isFinite(result.skill?.dps), state + " " + id + " skill");
        assert.ok(Number.isFinite(result.cycleDps), state + " " + id + " cycle");
        count++;
      }
    }
  }
  assert.equal(count, 56);
});

test("Acrbot S1 uses the elite seasonal multiplier, attack SP and four blocked targets", () => {
  const report = run("char_618_acrbot", "acrbot_1", { enemy: { targets: 5 }, assumptions: { blocked: 4 } });
  const atk = (821 + 30) * 2.2;
  near(report.normal.atk, atk);
  near(report.skill.atk, atk * (1 + 1.9));
  near(report.skill.interval, 1);
  near(report.recharge, 18 * 1.6);
  near(report.skill.totalDamage, atk * 2.9 * 20 * 4);
  near(report.cycleDps, ((atk / 1.6) * (18 * 1.6) + atk * 2.9 * 20) / (20 + 18 * 1.6));
  assert.equal(report.ctx.state.slots, 6);
});

test("Logos S2 has 40 ticks and Y module rolls two independent talent procs with full probability", () => {
  const report = run("char_4133_logos", "logos_2", { enemy: { res: 25 }, analysisMode: "timeline" });
  const atk = 632 + 60;
  const scales = 10 * 0.5 + 0.1 * (9 * 10 / 2) + 30 * 1.5;
  const direct = (atk * scales + 40 * 150) * 0.85;
  const bonus = 40 * 2 * 0.4 * (atk * 0.65 + 150) * 0.85;
  near(report.skill.damage, direct + bonus);
  near(report.skill.dps, (direct + bonus) / 20);
  assert.equal(roundLog(report, report.ctx.source.name).length, 40);
  const shifted = run("char_4133_logos", "logos_2", { config: { skillFrames: 99 }, assumptions: { aspdAdd: 100 } });
  assert.equal(shifted.skill.frame.timing.mode, "fixed");
  assert.equal(shifted.skill.frame.timing.frames, 15);
  near(shifted.skill.interval, 0.5);
  near(shifted.skill.dps, (direct + bonus) / 20 / 0.85);
  const graded = run("char_4133_logos", "logos_3", { enemy: { elite: true } });
  near(graded.startup, (45 - 18) / (1 + (1 + 0.4 * 2) / 1.6));
});

test("Wisdel S3 spends exactly six rounds after enemies arrive, applying DEF to each packet", () => {
  const report = run("diy5.char_1035_wisdel", "wisdel_3", { analysisMode: "timeline", enemy: { def: 500, airborne: true },
    assumptions: { enterAt: 35, seconds: 70 } });
  const atk = 652 * 2.5;
  const shot = 1.9 * 1.15 * atk;
  const perAttack = (shot - 500) + (shot / 2 - 500) + (atk * 1.5 - 500);
  near(report.normal.dps, 0);
  near(report.skill.damage, perAttack * 6);
  near(report.skill.duration, (2.1 + 2.9) * 5);
  near(report.timeline.firstCast, 23);
  near(report.timeline.firstEnd, 60);
  assert.equal(roundLog(report, report.ctx.source.name).length, 6);
  near(report.timeline.firstActiveDamage, 6 * perAttack);
});

test("Wisdel summon attacks are independent, with level-derived panel and delayed first cast", () => {
  const cfg = { analysisMode: "timeline", assumptions: { wisdelSummons: 3, seconds: 65 } };
  const report = run("diy5.char_1035_wisdel", "wisdel_3", cfg);
  const unit = data.tokens.token_10035_wisdel_wward;
  const hits = report.timeline.log.filter(e => e.event === "damage" && e.note === unit.name);
  assert.ok(hits.length > 3);
  near(hits[0].t, 5);
  near(hits[0].amount, Math.round(660 + (777 - 660) * (60 - 1) / (90 - 1)));
  assert.equal(report.timeline.log.filter(e => e.event === "deploy" && e.note === unit.name).length, 3);
});

test("Eyjafjalla includes random deployment SP, fixed RES penetration and the repeated S1 buff", () => {
  const report = run("char_180_amgoat", "amgoat_3", { enemy: { res: 25 } });
  near(report.startup, 80 - 40 - (7 + 15) / 2);
  near(report.normal.hit, (608 + 40) * 1.14 * 0.85);
  near(report.skill.dps, (608 + 40) * (1 + 0.14 + 0.85) * 0.85 / 0.5);
  const repeat = run("char_180_amgoat", "amgoat_1");
  assert.ok(repeat.steadySkill.atk > repeat.skill.atk);
  near(repeat.cycleDps, (repeat.normal.dps * 39 + repeat.steadySkill.damage) / (39 + 25));
});

test("Archet S2 has 5–1 bounce hits, periodic attack SP and conditional shield SP", () => {
  const options = { enemy: { targets: 5 }, assumptions: { seconds: 27 }, analysisMode: "timeline" };
  const report = run("char_332_archet", "archet_2", options);
  const each = (494 + 17) * 1.2;
  near(report.skill.hit, each * 5);
  near(report.skill.totalDamage, each * (5 + 4 + 3 + 2 + 1));
  near(report.skill.dps, each * 5 / 0.6);
  near(report.startup, 12 / (30 / 27 + 1 / 2.5));
  near(report.timeline.activeDps, report.skill.dps);
  const shield = run("char_332_archet", "archet_2", { ...options, assumptions: { seconds: 22, incomingEvery: 1 } });
  assert.equal(shield.normal.frame.fx.initialSp, 0);
  assert.ok(shield.timeline.firstCast < report.timeline.firstCast);
  near(shield.startup, (12 - 7) / (30 / 27 + 1 / 2.5));
});

test("Talulah S3 uses two wave cadences, attenuates repeat hits and picks the burning damage type", () => {
  const report = run("char_4247_oxi", "oxi_3", { enemy: { status: "burn", elementRes: 25 },
    assumptions: { waveHits: 2 }, analysisMode: "timeline" });
  assert.equal(report.skill.impacts, 15);
  assert.equal(report.skill.rows.length, 30);
  assert.ok(report.skill.rows.every(row => row.type === "element"));
  near(report.skill.rows[0].amount, 831 * 2.2 * 1.75 * 0.75);
  near(report.skill.rows[1].amount, report.skill.rows[0].amount * 0.15);
  const hits = roundLog(report, report.ctx.source.name);
  assert.equal(hits.length, 30);
  near(hits[0].t - report.timeline.firstCast, 80 / 30);
  near(hits[12].t - report.timeline.firstCast, 20);
  assert.ok(hits.at(-2).amount > hits[0].amount);
  near(report.skill.duration, 36);
});

test("Talulah S2 depends on receiving a hit during the stance", () => {
  const base = run("char_4247_oxi", "oxi_2");
  near(base.skill.dps, 0);
  const report = run("char_4247_oxi", "oxi_2", { analysisMode: "timeline",
    assumptions: { incomingEvery: 1, seconds: 16 }, enemy: { res: 20 } });
  near(report.skill.hit, 831 * 2.3 * 0.8);
  assert.ok(report.cycleDps > base.cycleDps);
  near(report.timeline.firstEnd, 1);
  near(report.timeline.firstActiveDamage, 831 * 2.3 * 0.8);
});

test("Mlynar S2 has different first and steady attack, with two individually mitigated hits", () => {
  const report = run("char_4064_mlynar", "mlynar_2", { enemy: { def: 500 } });
  const hit = atk => 2 * (atk * 1.6 * 1.1 - 500);
  near(report.skill.atk, 355 * 3);
  near(report.steadySkill.atk, 355 * 2.5);
  assert.equal(report.skill.frame.timing.frames, 43);
  near(report.skill.dps, hit(355 * 3) * 30 / 43);
  near(report.cycleDps, hit(355 * 2.5) * 14 / (20 + 30));
  assert.equal(report.normal.frame.attrs.block, 0);
});

test("Ch'en S3 ray uses ordinary HP and RES while her subsequent hits can change type", () => {
  const report = run("diy5.char_1050_chen3", "chen3_3", { enemy: { hp: 5e6, ordinaryHp: 100000, res: 50, boss: true } });
  const arts = report.skill.rows.filter(row => row.type === "arts");
  assert.equal(arts.length, 1);
  near(arts[0].power, 6000);
  near(arts[0].amount, 3000);
  assert.equal(report.skill.rows.filter(row => row.type === "physical").length, 3);
  const flight = run("diy5.char_1050_chen3", "chen3_3", { enemy: { hp: 100000, airborne: true } });
  near(flight.skill.damage, 6000);
});

test("Mlynar S2 retains charge after attack kills and S3 resolves true damage before physical damage", () => {
  const carry = run("char_4064_mlynar", "mlynar_2", { analysisMode: "timeline",
    enemy: { targets: 2, hp: 3000 }, assumptions: { finiteHp: true, repeatEnemy: true, seconds: 90 } });
  const starts = carry.timeline.log.filter(row => row.event === "skillStart");
  assert.equal(starts.length, 2);
  const firstHits = starts.map(start => carry.timeline.log.find(row => row.event === "damage" &&
    row.note === carry.ctx.source.name && row.t >= start.t).amount);
  near(firstHits[0], firstHits[1]);
  const counter = run("char_4064_mlynar", "mlynar_3", { analysisMode: "timeline" });
  assert.equal(counter.skill.rows[0].type, "true");
  const event = counter.timeline.log.find(row => row.event === "damage");
  assert.equal(event.note, counter.skill.rows[0].label);
});

test("Ch'en S2 transfers remaining strikes and then holds the six-second attack buff", () => {
  const report = run("diy5.char_1050_chen3", "chen3_2", { analysisMode: "timeline",
    enemy: { targets: 2, hp: 4500 }, assumptions: { seconds: 25, enterAt: 11, firstAttack: 1, finiteHp: true } });
  const strikes = roundLog(report, report.ctx.source.name + " · 斩击");
  assert.equal(strikes.length, 4);
  near(strikes[2].t - strikes[1].t, 0.4);
  near(report.timeline.firstEnd - strikes.at(-1).t, 6);
  near(report.skill.duration, 10);
  near(report.skill.followupAtk, 627 * (1 + 0.13 + 2.6));
});

test("Talulah S1 ignores airborne targets and Mlynar only hits them with S3", () => {
  const options = { enemy: { airborne: true, def: 0, res: 0 } };
  near(run("char_4247_oxi", "oxi_1", options).skill.dps, 0);
  near(run("char_4064_mlynar", "mlynar_2", options).skill.dps, 0);
  assert.ok(run("char_4064_mlynar", "mlynar_3", options).skill.dps > 0);
});

test("elite Acrbot equipment survives local configuration sanitation with all six slots", () => {
  const ui = defaultState();
  ui.config.operator = "char_618_acrbot";
  ui.config.state = "elite";
  ui.config.equipment = data.equipment.slice(0, 6).map(item => item.id);
  assert.deepEqual(cleanUI(ui, db).config.equipment, ui.config.equipment);
});
