import { readFileSync, writeFileSync } from "node:fs";
import { coverageReport } from "../src/ui/inspect.mjs";
import { covenantCoverage } from "../src/engine/season.mjs";
import { COMBAT_FPS } from "../src/engine/rules.mjs";
import { stackCatalogue } from "../src/engine/stack-traits.mjs";
import { regulationOperators } from "../src/engine/regulation-output.mjs";
import { basicProfile, skillProfile } from "../src/engine/profiles.mjs";
import { calculate } from "../src/engine/timeline.mjs";
import { expandedOperators } from "../src/engine/season-output.mjs";
import { MORPHIS_CODE } from "../src/engine/morphis.mjs";
import { specialistOperators } from "../src/engine/specialist-output.mjs";
import { additionalOperators } from "../src/engine/extended-output.mjs";

const path = name => new URL("../" + name, import.meta.url);
const db = JSON.parse(readFileSync(path("data/season.json"), "utf8"));
const report = coverageReport(db);
const phases = ["initial", "elite"];
const stacking = Object.fromEntries(phases.map(phase => {
  const rows = stackCatalogue(db, phase);
  return [phase, { slots: rows.length, named: rows.filter(row => row.op.category !== "backup").length,
    traits: rows.reduce((sum, row) => sum + row.rules.length, 0) }];
}));
const groups = ["preset", "slot", "backup", "special"];
const statusIds = ["verified", "estimate", "unavailable", "healing"];
const stat = { initial: {}, elite: {} };
const rows = db.operators.map(op => {
  const basic = basicProfile(op);
  const states = Object.fromEntries(phases.map(phase => {
    const status = report.profileStates.get(op.id + "/" + phase);
    stat[phase][status] = (stat[phase][status] ?? 0) + 1;
    const data = op.states[phase];
    return [phase, {
      status, requestedPhase: data.requestedPhase, phase: data.phase, level: data.actualLevel, skillLevel: data.skillLevel,
      module: data.moduleLevel ? data.module : null, moduleLevel: data.moduleLevel,
      skills: data.skills.map(skill => {
        const model = skillProfile(skill);
        return { id: skill.id, name: skill.name, level: skill.level, handler: model.kind,
          supported: model.kind !== "unavailable" && basic.mode !== "complex" };
      }),
    }];
  }));
  return {
    id: op.id, name: op.name, tier: op.tier, category: op.category,
    verification: op.verified ? "data-matched" : "unverified", source: op.source,
    attack: { type: basic.mode === "attack" ? basic.type : null, hits: basic.enabled ? basic.hits : null,
      targets: basic.enabled ? basic.targets : null, mode: basic.mode, checkedProfile: basic.reviewed },
    states,
  };
});

const priorityChars = [
  "char_618_acrbot", "char_4133_logos", "char_1035_wisdel", "char_180_amgoat",
  "char_332_archet", "char_4247_oxi", "char_4064_mlynar", "char_1050_chen3",
];
const priorityDb = { ...db, operators: [...db.operators, ...db.customCandidates] };
const testEnvironment = { enemy: { def: 500, res: 25 }, assumptions: { seconds: 60, incomingEvery: 1 } };
const priorityRows = priorityChars.flatMap(charId => priorityDb.operators.filter(op =>
  op.charId === charId && op.category !== "backup").map(op => {
  const states = Object.fromEntries(phases.map(state => [state, op.states[state].skills.map(skill => {
    const report = calculate(priorityDb, { operator: op.id, state, skill: skill.id }, testEnvironment, { fast: true });
    return { id: skill.id, name: skill.name, status: report.status,
      skillDps: Number.isFinite(report.skill?.dps), cycleDps: Number.isFinite(report.cycleDps) };
  })]));
  return { id: op.id, name: op.name, tier: op.tier, candidate: !!op.candidate, states };
}));
const skillCount = new Set(priorityRows.flatMap(op => op.states.elite.map(skill => skill.id))).size;
const priorityCheck = skills => skills.filter(skill => skill.skillDps && skill.cycleDps).length + " / " + skills.length;

const outputPresetRows = codes => db.operators.filter(op => op.id === op.charId && codes.has(op.id.split("_").at(-1)))
  .map(op => ({
    id: op.id, name: op.name, tier: op.tier, source: op.source,
    states: Object.fromEntries(phases.map(state => {
      const data = op.states[state];
      const report = calculate(db, { operator: op.id, state, skill: "default" },
        { enemy: { def: 450, res: 30 }, assumptions: { seconds: 160 } }, { fast: true });
      return [state, {
        phase: data.phase, level: data.actualLevel, skillLevel: data.skillLevel,
        module: data.moduleLevel > 0 ? data.module : null, moduleLevel: data.moduleLevel, panel: data.panel,
        traits: data.traits.map(trait => trait.id), preset: report.ctx.source.id, presetName: report.ctx.source.name,
        sp: report.ctx.source.spCost, initialSp: report.ctx.source.initialSp,
        recovery: report.ctx.source.recovery, charges: report.ctx.source.charges, rawDuration: report.ctx.source.duration,
        normalFrames: report.normal.frame.timing.frames,
        skillFrames: report.ctx.skill.kind === "instant" ? null : report.skill?.frame.timing.frames ?? null,
        skillDps: Number.isFinite(report.skill?.dps), cycleDps: Number.isFinite(report.cycleDps),
        status: report.status, skills: data.skills.filter(skill => skillProfile(skill).kind !== "unavailable").map(skill => skill.id),
      }];
    })),
  }));
const expandedRows = outputPresetRows(expandedOperators);
const additionalRows = outputPresetRows(additionalOperators);
const specialistRows = priorityDb.operators.filter(op => ([specialistOperators, regulationOperators].some(codes => codes.has(op.charId.split("_").at(-1))) || op.charId.endsWith("_" + MORPHIS_CODE)) &&
  (op.candidate || op.id === op.charId)).map(op => ({
  id: op.id, name: op.name, tier: op.tier, candidate: !!op.candidate, source: op.source,
  states: Object.fromEntries(phases.map(state => {
    const data = op.states[state];
    return [state, {
      phase: data.phase, level: data.actualLevel, skillLevel: data.skillLevel, panel: data.panel,
      module: data.module, moduleLevel: data.moduleLevel, traits: data.traits.map(trait => trait.id),
      skills: data.skills.map(skill => {
        const result = calculate(priorityDb, { operator: op.id, state, skill: skill.id }, testEnvironment, { fast: true });
        return { id: skill.id, name: skill.name, status: result.status, skillDps: Number.isFinite(result.skill?.dps),
          cycleDps: Number.isFinite(result.cycleDps), timing: result.skill?.frame.timing.frames,
          requiresMeasuredWindow: result.ctx.skill.kind === "instant" || result.ctx.skill.degenBlockedHits > 0 };
      }),
    }];
  })),
}));
const specialistStates = specialistRows.flatMap(op => Object.values(op.states).flatMap(state => state.skills));
const specialistSkillCount = new Set(specialistStates.map(skill => skill.id)).size;
const expandedSkillCount = new Set(expandedRows.flatMap(op => op.states.elite.skills)).size;
const metricCoverage = expandedRows.flatMap(op => Object.values(op.states));
const durationNote = state => state.skillDps ? state.cycleDps ? "技能及全周期" : "技能" : "全周期，瞬发窗待实测";

const tiers = Array.from({ length: 6 }, (_, index) => {
  const n = index + 1;
  const all = db.operators.filter(row => row.tier === n);
  return [n, ...groups.map(group => all.filter(op => op.category === group).length),
    db.customSlots.filter(row => row.tier === n).length, all.length];
});
const category = { preset: "固定干员", slot: "原型对应的参战干员", special: "策略专属", backup: "原型补位" };
const grouped = group => db.operators.filter(row => row.category === group).length;
const rawVerified = db.operators.filter(op => op.verified).length;
const unique = new Set(db.operators.map(op => op.charId)).size;
const distinctEnemy = new Set(db.enemies.map(row => row.key)).size;
const rankPct = (value, total) => (value / total * 100).toFixed(1) + "%";
const counts = [
  ...phases.map(phase => [phase === "initial" ? "初始" : "精锐", ...statusIds.map(status => stat[phase][status] ?? 0)]),
  ["合计", ...statusIds.map(status => phases.reduce((sum, phase) => sum + (stat[phase][status] ?? 0), 0))],
];
const dataBonds = db.bonds.map(bond => ({
  id: bond.id, name: bond.name, category: bond.category, minimum: bond.minimum, thresholds: bond.thresholds,
  thresholdType: bond.thresholdType, coverage: covenantCoverage[bond.id]?.[0] ?? "仅登记",
  description: covenantCoverage[bond.id]?.[1] ?? "", source: bond.source,
}));
const bondGroups = Object.fromEntries([...new Set(dataBonds.map(bond => bond.coverage))].map(label =>
  [label, dataBonds.filter(bond => bond.coverage === label).length]));
const row = cells => "| " + cells.join(" | ") + " |";
const table = (headers, lines) => [row(headers), row(headers.map(() => "---")), ...lines.map(row)].join("\n");
const markdown = [
  "# 规程序列Ⅰ数据与计算覆盖率",
  "",
  db.meta.date + " 快照，赛季键 `" + db.meta.season + " / " + db.meta.id + "`。",
  "",
  "## 数据覆盖",
  "",
  "| 项目 | 已匹配的记录 |",
  "| --- | --- |",
  "| 干员槽位 | " + rawVerified + " / " + db.operators.length + " 条来自活动表及干员表，涉及 " + unique + " 个干员 ID |",
  "| 具名主槽位 | " + groups.filter(id => id !== "backup").map(id => grouped(id) + " " + category[id]).join("＋") + " |",
  "| 原型补位 | " + grouped("backup") + " 条，按替代槽位保留盟约、特质及养成 |",
  "| 自选槽位 | " + db.customSlots.length + " 个空槽位，另有 " + (db.customCandidates?.length ?? 0) + " 条按阵营规则推导的候选配置 |",
  "| 盟约 | " + db.bonds.length + " / " + db.bonds.length + "（10 核心，16 附加及特殊） |",
  "| 装备 | " + db.equipment.length + " 条棋子记录，含基础、进阶和组合 |",
  "| 策略 | " + db.strategies.length + " 条赛季策略配置 |",
  "| 敌人 | " + db.enemies.length + " 条面板，含 " + distinctEnemy + " 个敌人键及多个数据等级 |",
  "| 召唤物 | " + Object.keys(db.tokens).length + " 条基础数据 |",
  "",
  table(["等阶", "固定", "原型对应参战", "补位", "策略专属", "自选占位", "具名记录"], tiers),
  "",
  "## 干员计算覆盖",
  "",
  "统计使用各槽位的赛季预设技能与默认模组。场景为 " + COMBAT_FPS + " 帧／秒、静态、单目标、防御 500、法抗 25、60 秒、未激活盟约、无额外装备和实际持有加成。",
  "",
  table(["状态", "已验证机制下的理论值", "含简化假设的估算值", "暂不支持计算", "治疗／辅助"], counts),
  "",
  "- 经审查的普攻模型覆盖 " + report.normal + " / " + db.operators.length * 2 + " 个槽位状态（" +
    rankPct(report.normal, db.operators.length * 2) + "）。",
  "- 有可执行预设输出的槽位状态 " + report.supportedVariants + " / " + db.operators.length * 2 +
    "（包括估算）。技能与状态组合中，绑定处理器的有 " + report.mappedSkills + " / " + report.totalSkills +
    "。处理器覆盖数含部分机制和辅助效果。",
  "- 实际配置的结论取决于技能、模组、盟约阈值和战斗假设。排行榜只纳入当前条件下的已验证理论值。",
  "",
  "逐条字段与阶段支持情况见 [coverage.json](../data/coverage.json)。",
  "",
  "## 八名优先干员",
  "",
  "共 " + skillCount + " 个不同技能。下表使用上述测试环境，加设每秒一次受击以覆盖塔露拉二技能。计数表示同时返回有限的技能 DPS 与全周期 DPS，包含已标注的估算值。",
  "",
  table(["干员", "阶", "身份", "初始技能", "精锐技能"], priorityRows.map(op => [
    op.name, op.tier, op.candidate ? "自选候选" : "本期具名槽位", priorityCheck(op.states.initial), priorityCheck(op.states.elite),
  ])),
  "",
  "## 第二批十五名干员",
  "",
  "在防御 450、法抗 30、持续接敌的单目标案例中，" + metricCoverage.filter(state => state.cycleDps).length + " / " +
    metricCoverage.length + " 个预设状态可计算全周期 DPS，" + metricCoverage.filter(state => state.skillDps).length + " / " +
    metricCoverage.length + " 个无需填写额外动作帧即可显示技能 DPS。雪猎、黑键和鸿雪的瞬发窗口由实测帧输入。",
  "共 " + expandedSkillCount + " 个技能已接入处理器，涵盖场景估算和永久技能。逐项资料见 [第二批干员复核](第二批干员复核.md)。",
  "",
  table(["干员", "阶", "预设技能", "初始", "精锐"], expandedRows.map(op => [op.name, op.tier,
    op.states.initial.presetName, durationNote(op.states.initial), durationNote(op.states.elite)])),
  "",
  "## 第三批干员（当前名单）",
  "",
  "当前共有 " + additionalRows.length + " 名具名干员。矩在 1.0.1 轮替。灵知的零度爆发可用实测动作帧计算技能 DPS。详见 [第三批输出适配](第三批输出适配.md)。",
  "",
  table(["干员", "阶", "预设技能", "初始", "精锐"], additionalRows.map(op => [op.name, op.tier,
    op.states.initial.presetName, durationNote(op.states.initial), durationNote(op.states.elite)])),
  "",
  "## 第四批干员、莫菲丝及规程帧率复核",
  "",
  "覆盖 " + specialistSkillCount + " 个独立技能及 " + specialistStates.length + " 个阶位与养成组合。以下为未填实测帧时，静态技能 DPS 和全周期 DPS 均有数值的组合数。",
  "瞬发技能可录入实测帧。克莱门莎三技能的全周期需在时间轴中观测到第二次开技。详见 [第四批干员适配](第四批干员适配.md) 和 [1.0.1 更新与莫菲丝](1.0.1更新与莫菲丝.md)。本次三名干员的规则见 [20 帧与三名干员](20帧与三名干员.md)。",
  "",
  table(["干员", "阶", "身份", "初始", "精锐"], specialistRows.map(op => [
    op.name, op.tier, op.candidate ? "自选候选" : "固定干员", priorityCheck(op.states.initial.skills), priorityCheck(op.states.elite.skills),
  ])),
  "",
  "## 干员叠层特质覆盖",
  "",
  table(["状态", "具名主槽位", "含原型补位", "可计算特质条目"], phases.map(phase => [phase === "initial" ? "初始" : "精锐",
    stacking[phase].named, stacking[phase].slots, stacking[phase].traits])),
  "",
  "按本赛季结构化特质分别识别层数、上限与赠予。计算条件和待实测边界见 [盟约叠层计算](盟约叠层计算.md)。",
  "",
  "## 盟约计算覆盖",
  "",
  Object.entries(bondGroups).map(([label, count]) => label + " " + count + " 项").join(" · ") + "。",
  "",
  table(["盟约", "启用人数", "计算覆盖", "范围"], dataBonds.map(bond => [bond.name, bond.minimum, bond.coverage, bond.description])),
  "",
  "来源为 [规程赛季盟约记录](https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录) 与 [盟约·特质查询](https://static.prts.wiki/app/spdatabase/index.html)。",
  "",
].join("\n");

writeFileSync(path("docs/覆盖率.md"), markdown, "utf8");
writeFileSync(path("data/coverage.json"), JSON.stringify({
  schema: 1, season: db.meta.id, collected: db.meta.date, fps: COMBAT_FPS,
  counts: stat, stacking, total: db.operators.length, unique, targets: distinctEnemy, bondGroups, bonds: dataBonds, operators: rows, priorityOperators: priorityRows, expandedOperators: expandedRows, additionalOperators: additionalRows, specialistOperators: specialistRows,
}, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ operators: db.operators.length, unique, stages: stat, basic: report.normal,
  mappedSkills: report.mappedSkills, totalSkills: report.totalSkills, prioritySkills: skillCount,
  expanded: expandedRows.length, expandedSkills: expandedSkillCount, modeCoverage: metricCoverage.filter(state => state.skillDps).length, bondGroups }, null, 2));
