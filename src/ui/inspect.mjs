import { attackTiming, attributeNames, REGULATION_FRAME_RULE, DAMAGE_LABELS, stageNames, FORMULAS, FRAME_RULE, TERMS } from "../engine/rules.mjs";
import { calculate, SUPPORT } from "../engine/timeline.mjs";
import { basicProfile, skillProfile } from "../engine/profiles.mjs";
import { covenantCoverage } from "../engine/season.mjs";
import { categories, tierText, bondCategory, qualityNames } from "./state.mjs";
import { action, cardTitle, fold, hasAttackCadence, html, inputField, num, selectField, segment, sourceLink } from "./forms.mjs";
import { resultHero, supportBadge } from "./results.mjs";

const eventsZh = { deploy: "部署", enemyEnter: "敌人入场", attack: "攻击", hit: "命中", damage: "造成伤害",
  defeat: "击倒", takeHit: "受击", skillStart: "开启技能", skillEnd: "结束技能", elementBreak: "元素爆发", resource: "资源变化" };
const spNames = { INCREASE_WITH_TIME: "自然回复", INCREASE_WHEN_ATTACK: "攻击回复",
  INCREASE_WHEN_TAKEN_DAMAGE: "受击回复", 8: "被动" };

function facts(pairs) {
  return '<div class="facts">' + pairs.map(([label, value]) => '<div class="fact"><span>' + html(label) +
    '</span><b>' + html(value) + "</b></div>").join("") + "</div>";
}

function formatSeconds(seconds) {
  return seconds === Infinity ? "常驻" : num(seconds) + " s";
}

function tableOf(headers, rows) {
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(text => "<th>" + text + "</th>").join("") +
    '</tr></thead><tbody>' + rows.map(cells => "<tr>" + cells.map(cell => "<td>" + cell + "</td>").join("") +
      "</tr>").join("") + "</tbody></table></div>";
}

export function detailPage(db, ui) {
  const report = calculate(db, ui.config, ui.env, { trace: true });
  const ctx = report.ctx;
  if (!ctx) return { markup: resultHero(report), csv: [], charts: [] };
  const normal = report.normal.frame;
  const burst = report.skill?.frame;
  const merged = frame => [...frame.rawMods, ...frame.fx.mods, ...frame.fx.defMods, ...frame.fx.resMods];
  const basic = Object.keys(ctx.panel).map(key => [
    html(attributeNames[key] ?? key), num(ctx.panel[key]), num(normal.attrs[key]), num(burst?.attrs[key]),
  ]);
  const modifiers = merged(normal).map(mod => ["普攻", mod]);
  if (burst) {
    const names = new Set(merged(normal).map(mod => mod.label + "/" + mod.key + "/" + mod.stage + "/" + mod.value));
    for (const mod of merged(burst)) if (!names.has(mod.label + "/" + mod.key + "/" + mod.stage + "/" + mod.value)) modifiers.push(["技能", mod]);
  }
  const formatModifier = (mode, mod) => [
    mode, html(mod.label), html(attributeNames[mod.key] ?? mod.key), html(stageNames[mod.stage] ?? mod.stage),
    mod.stage === "rate" ? num(mod.value * 100) + "%" : num(mod.value), sourceLink(mod.url),
  ];
  const relevant = Object.values(ctx.bonds.view).filter(bond => bond.active || bond.count || bond.permanent || bond.temporary);
  const bonds = relevant.map(bond => [html(bond.name), num(bond.count), num(bond.activation), num(bond.phaseCount),
    num(bond.permanent), num(bond.temporary), bond.active ? "激活" : "未激活", sourceLink(bond.source)]);
  const impacts = [...report.normal.rows.map(row => ["普攻", row]), ...(report.skill?.rows ?? []).map(row => ["技能", row])];
  const showHit = ([mode, row]) => [mode, html(row.label), DAMAGE_LABELS[row.type],
    num(row.power), num(row.defense), num(row.resist), num(row.mitigated), num(row.scale), num(row.weight * 100) + "%", num(row.amount)];
  const steady = report.steadySkill;
  const timing = facts([
    ["第一次充能与起手", num(report.startup) + " s"], ["再次充能与起手", num(report.recharge) + " s"],
    ["技能技力需求", num(normal.adjustedCost)], ["固定额外初始技力", num(normal.fx.initialSp)],
    ...(normal.fx.deploySpRange ? [["随机部署技力", normal.fx.deploySpRange[0] + "–" + (normal.fx.deploySpRange[1] - 1)]] : []),
    ...(normal.fx.periodicSp ? [["天赋定时回技", normal.fx.periodicSp.amount + " / " + normal.fx.periodicSp.every + " s"]] : []),
    ...(burst ? [["首轮技能窗口", formatSeconds(report.skill.dpsWindow ?? report.skill.duration)]] : []),
    ...(report.skill?.impacts ? [["计划攻击／波数", num(report.skill.impacts)]] : []),
    ...(report.skill?.followupAtk ? [["后段强化攻击力", num(report.skill.followupAtk)]] : []),
    ...(steady && steady.atk !== report.skill.atk ? [["稳态开技攻击力", num(steady.atk)]] : []),
    ["固定物穿／法穿", num(normal.fx.pen.def) + " / " + num(normal.fx.pen.res)],
    ["百分比物穿／法穿", num(normal.fx.pen.defRate * 100) + "% / " + num(normal.fx.pen.resRate * 100) + "%"],
  ]);
  const cadence = [];
  if (hasAttackCadence(normal)) cadence.push(["普攻", normal.timing]);
  if (hasAttackCadence(burst)) cadence.push([burst.model.overloadFrames ? "技能前段" : "技能", burst.timing]);
  if (burst?.model.overloadFrames) cadence.push(["过载", attackTiming(burst.attrs.interval, burst.attrs.aspd,
    { fixedFrames: burst.model.overloadFrames, fps: burst.timing.fps })]);
  if (report.skill?.followupTiming) cadence.push(["技能后续普攻", report.skill.followupTiming]);
  const timingModes = { attackSpeed: "攻速对齐", fixed: "固定节奏", measured: "实测覆盖" };
  const timeCells = cadence.map(([label, rate]) => [
    label, timingModes[rate.mode], num(rate.base), rate.mode === "fixed" ? "—" : num(rate.effectiveSpeed),
    rate.mode === "fixed" ? "—" : num(rate.cooldown * rate.fps), num(rate.frames), num(rate.seconds), num(rate.perSecond),
  ]);
  const amplifiers = Object.values(ctx.amplifiers).filter(Boolean);
  const effectiveAmps = new Set(normal.fx.amplifiers.map(row => row.name));
  const timelineRows = report.timeline?.log ?? [];
  const sim = report.timeline ? '<section class="card">' + cardTitle("事件时间轴", "clock") +
    facts([["首个技能启动", num(report.timeline.firstCast) + " s"], ["已开启技能", num(report.timeline.casts)],
      ["首轮技能攻击伤害", num(report.timeline.firstActiveHit)], ["首个技能窗口伤害", num(report.timeline.firstActiveDamage)], ["观测技能 DPS", num(report.timeline.activeDps)],
      ["首轮观测周期 DPS", num(report.timeline.observedCycleDps)], ["整场平均 DPS", num(report.timeline.battleDps)], ["击倒", num(report.timeline.kills)],
      ["元素损伤", num(report.timeline.injury)]]) +
    fold("查看事件记录（最多 650 条）", tableOf(["逻辑帧", "秒", "事件", "对象／来源", "伤害", "当前技力"],
      timelineRows.map(entry => [num(entry.frame), num(entry.t), html(eventsZh[entry.event] ?? entry.event), html(entry.note), num(entry.amount), num(entry.sp)])), "detail.timeline", true) +
    "</section>" : "";
  const alerts = report.messages.length ? '<ul class="source-list">' + report.messages.map(message => "<li>" + html(message) + "</li>").join("") + "</ul>" :
    '<p class="sub">当前配置满足已建模的静态计算条件。</p>';
  const markup = resultHero(report) + '<section class="card">' + cardTitle("属性修饰阶段", "details") +
    '<p class="sub">实际属性 = [(原始属性 + 直接加算) × (1 + Σ直接乘算) + 最终加算] × Π最终乘算。' +
    " " + sourceLink(FORMULAS + "#属性基本公式", "PRTS 公式") + "</p>" + tableOf(["属性", "赛季基础", "普攻实际", "技能实际"], basic) +
    fold("逐项列出修饰", modifiers.length ? tableOf(["窗口", "来源", "属性", "阶段", "数值", "资料"],
      modifiers.map(([mode, mod]) => formatModifier(mode, mod))) : '<p class="sub">当前没有属性修饰。</p>', "detail.mods", true) +
    '</section><section class="card">' + cardTitle("技能与盟约条件", "equipment") + timing +
    (timeCells.length ? '<h3>攻击帧数</h3><p class="sub">攻速与基础间隔分别结算。每秒次数为 ' + ctx.assumptions.fps + ' ÷ 循环帧数。 ' +
      sourceLink(FORMULAS + "#攻速公式", "攻速公式") + " · " + sourceLink(FRAME_RULE, "帧对齐") + " · " + sourceLink(REGULATION_FRAME_RULE, "规程帧率") + "</p>" +
      tableOf(["窗口", "规则", "基础间隔（秒）", "参与攻速", "未取整帧", "循环帧数", "间隔（秒）", "每秒次数"], timeCells) : "") +
    (ctx.source ? '<p class="sub profile-copy">' + html(ctx.source.name + " · " + ctx.source.description) + " " + sourceLink(ctx.op.source) + "</p>" : "") +
    (ctx.bonds.stackApplied ? '<p class="sub">当前层数来自盟约叠层快照。 ' + action("查看叠层来源", "tab", "stacks", "small quiet") + "</p>" : "") +
    (bonds.length ? fold("激活判定", tableOf(["盟约", "原始人数", "判定人数", "阈值人数", "永久层", "临时层", "结果", "资料"], bonds), "detail.bonds", true) : "") +
    '</section><section class="card">' + cardTitle("逐段伤害结算", "target") +
    '<p class="sub">先结算攻击倍率，再应用防御、法抗或元素抗性，最后应用伤害修饰。期望列已计入触发概率。 ' +
    sourceLink(FORMULAS + "#伤害", "伤害公式") + " · " + sourceLink(TERMS, "伤判术语") + "</p>" +
    (impacts.length ? tableOf(["窗口", "伤害来源", "类型", "原始伤害", "有效防御", "有效法抗", "减伤后", "伤害倍率", "权重", "期望"],
      impacts.slice(0, 100).map(showHit)) : '<p class="sub">当前窗口无可用的直接伤害记录。</p>') +
    (report.skill?.hitPhases ? fold("分阶段的每轮攻击", tableOf(["阶段", "主目标伤害", "所有目标伤害", "攻击间隔帧数"],
      report.skill.hitPhases.map(row => [html(row.name), num(row.hit), num(row.total), num(row.intervalFrames)])), "detail.hitPhases", true) : "") +
    (amplifiers.length ? fold("友方增幅技能", tableOf(["技能", "等级", "效果", "目标范围", "快照目标 1", "资料"],
      amplifiers.map(row => [html(row.name), row.level > 7 ? "专精 " + (row.level - 7) : num(row.level),
        row.scale ? "法术伤害 ×" + num(row.scale) : "脆弱 " + num(100 * row.frail) + "%",
        row.targets ? "前 " + row.targets + " 个目标" : "全部目标",
        effectiveAmps.has(row.name) ? "命中覆盖" : "时间窗外", sourceLink(row.url)])), "detail.amplifiers", true) : "") +
    (normal.fx.damageMods.length ? fold("伤害倍率来源", tableOf(["来源", "倍率", "资料"],
      normal.fx.damageMods.map(mod => [html(mod.label), num(mod.value), sourceLink(mod.url)])), "detail.damageMods", true) : "") +
    '</section>' + sim + '<section class="card">' + cardTitle("验证与假设", "data") + alerts + "</section>";
  const csv = report.timeline ? [["逻辑帧", "秒", "事件", "对象或来源", "伤害", "当前技力"], ...timelineRows.map(entry =>
    [entry.frame, entry.t, eventsZh[entry.event] ?? entry.event, entry.note, entry.amount, entry.sp])] :
    [["窗口", "伤害来源", "类型", "原始伤害", "有效防御", "有效法抗", "减伤后", "伤害倍率", "权重", "期望"],
      ...impacts.map(([mode, row]) => [mode, row.label, DAMAGE_LABELS[row.type], row.power, row.defense, row.resist, row.mitigated, row.scale, row.weight, row.amount])];
  return { markup, charts: [], csv };
}

const dataGroups = { operators: "干员", bonds: "盟约", equipment: "装备", strategies: "策略", enemies: "敌人", tokens: "召唤物" };
const coverageCache = new WeakMap();
const baseEnvironmentForCoverage = { analysisMode: "static", enemy: { def: 500, res: 25 }, assumptions: { seconds: 60 } };
export function coverageReport(db) {
  if (coverageCache.has(db)) return coverageCache.get(db);
  const roles = new Map();
  const profileStates = new Map();
  const counts = { verified: 0, estimate: 0, unavailable: 0, healing: 0 };
  let normal = 0;
  let supportedVariants = 0;
  let mappedSkills = 0;
  let totalSkills = 0;
  for (const op of db.operators.filter(row => !row.candidate)) {
    roles.set(op.category, (roles.get(op.category) ?? 0) + 1);
    for (const state of ["initial", "elite"]) {
      const result = calculate(db, { operator: op.id, state, skill: "default" }, baseEnvironmentForCoverage, { fast: true });
      profileStates.set(op.id + "/" + state, result.status);
      if (state === "initial") counts[result.status]++;
      if (basicProfile(op).reviewed && basicProfile(op).enabled) normal++;
      if (["verified", "estimate"].includes(result.status)) supportedVariants++;
      for (const skill of op.states[state].skills) {
        totalSkills++;
        if (skillProfile(skill).kind !== "unavailable" && basicProfile(op).mode !== "complex") mappedSkills++;
      }
    }
  }
  const report = { roles, profileStates, counts, normal, supportedVariants, mappedSkills, totalSkills };
  coverageCache.set(db, report);
  return report;
}

function parameterTable(params) {
  const rows = Object.entries(params ?? {}).map(([name, value]) => [html(name), html(value)]);
  return rows.length ? tableOf(["数据字段", "值"], rows) : "";
}

function operatorInspection(db, op, stateKey, coverage) {
  const state = op.states[stateKey];
  const profile = basicProfile(op);
  const status = coverage.profileStates.get(op.id + "/" + stateKey) ??
    calculate(db, { operator: op.id, state: stateKey }, baseEnvironmentForCoverage, { fast: true }).status;
  const tier = tierText[op.tier];
  const traitRows = state.traits.map(t => '<article class="rule-card"><h3>' + html(t.type ?? "卫戍特质") +
    '</h3><p class="sub profile-copy">' + html(t.text) + "</p>" + parameterTable(t.params) + "</article>").join("");
  const skillRows = state.skills.map(skill => '<article class="rule-card"><h3>' + html(skill.name) +
    (!op.candidate && skill.index === state.defaultSkill ? ' <span class="small-muted">赛季预设</span>' : "") + "</h3>" +
    '<p class="sub profile-copy">' + html(skill.description) + "</p>" +
    facts([["技能等级", skill.level], ["回复类型", spNames[skill.recovery] ?? skill.recovery],
      ["技力", skill.initialSp + " / " + skill.spCost], ["持续数据", skill.duration], ["可充能", skill.charges],
      ["伤害模型", profile.mode === "complex" || skillProfile(skill).kind === "unavailable" ? "待验证" : "已登记"]]) + "</article>").join("");
  const talents = state.talents.map(t => t.filter(c => !c.potential).at(-1)).filter(Boolean);
  const mods = op.modules.map(m => '<article class="rule-card"><h3>' + html(m.name) + " " + sourceLink(m.source) + "</h3>" +
    (m.levels.find(level => level.level === state.moduleLevel)?.effects ?? []).map(e => '<p class="sub profile-copy">' + html(e.description) + "</p>").join("") +
    "</article>").join("");
  const sections = [
    ["卫戍专属特质", traitRows], ["当前状态可用技能", skillRows],
    ["天赋与职业特性", '<p class="sub">' + html(op.professionTrait) + '</p>' +
      talents.map(t => '<p class="sub profile-copy"><b>' + html(t.name) + "</b> · " + html(t.description) + "</p>").join("")],
    ["模组与额外单位", mods + "<p class=\"sub\">关联召唤物 " + html(op.tokens.map(id => db.tokens[id]?.name ?? id).join("、") || "无") + "</p>"],
  ];
  return cardTitle(op.name, "single", supportBadge({ status })) +
    segment([["initial", "初始"], ["elite", "精锐"]], "dataView.phase", stateKey, false) +
    facts([["等阶／星级", tier + " / " + op.stars + "★"], ["职业／分支", op.profession + "／" + op.branch],
      ["类型", categories[op.category]], ["养成", "精英" + state.phase + " Lv." + state.actualLevel],
      ["普攻模板", profile.mode === "attack" ? DAMAGE_LABELS[profile.type] + "／" + profile.hits + "段" :
        profile.mode === "healing" ? "治疗／辅助" : profile.mode === "dormant" ? "常态停攻" : "待验证"],
      ["资料验证", op.verified ? "赛季与角色表已匹配" : op.candidate ? "规则推导候选" : "本地资料"], ["槽位", state.slots],
      ["预设模组", state.moduleLevel > 0 ? (op.modules.find(m => m.id === state.module)?.name ?? "缺少资料") + " Lv." + state.moduleLevel : "无"],
      ["盟约", state.bonds.map(id => db.bonds.find(b => b.id === id)?.name ?? id).join("／") || "—"]]) +
    tableOf(["面板属性", "赛季基础值"], Object.entries(state.panel).map(([k, v]) => [html(attributeNames[k] ?? k), num(v)])) +
    sections.map(([name, body], index) => fold(name, body || '<p class="sub">没有记录。</p>', "inspect.operator." + index, index === 0)).join("") +
    '<p class="sub">采集于 ' + html(op.collected || db.meta.date) + " · " + sourceLink(op.source, "干员资料") + "</p>";
}

function otherInspection(row, group, db) {
  const title = cardTitle(row.name, "data", sourceLink(row.source, "资料来源"));
  if (group === "enemies") {
    return title + facts([["资料范围", row.userImported ? "本地资料" : row.scope === "season-boss-base" ? "赛季领袖基础值" : "敌人图鉴基础值"],
      ["数据等级", row.level ?? "—"], ["来源键", row.key ?? row.id]]) +
      tableOf(["属性", "基础值"], Object.entries(row.panel ?? {}).map(([key, value]) => [html(attributeNames[key] ?? key), html(value)])) +
      (row.hpByMode ? fold("规程难度生命值", tableOf(["模式", "生命值"],
        Object.entries(row.hpByMode).map(([key, value]) => [html(db.modes.find(m => m.id === key)?.name ?? key), num(value)])), "inspect.enemyHp", true) : "");
  }
  if (group === "tokens") return title + '<p class="sub profile-copy">' + html(row.trait) + "</p>" +
    row.phases.map((phase, index) => fold("精英 " + index + " 基础面板", parameterTable(phase.panel), "inspect.token." + index)).join("");
  const extra = group === "bonds" ? facts([["分类", bondCategory[row.category]], ["激活人数", row.minimum],
    ["作用区域", { BOARD: "战场", BOARD_ALL_CHESS: "战场所有干员", BOARD_AND_DECK: "战场与整备" }[row.condition]],
    ["人数／层数阈值", row.thresholds.join("／") || "—"], ["支持层数输入", row.stackable ? "是" : "否"], ["计算状态", covenantCoverage[row.id]?.[0] ?? "仅登记"]]) :
    group === "equipment" ? facts([["品质", qualityNames[row.quality]], ["等阶", tierText[row.tier] ?? "—"], ["售价", row.price],
      ["配件组合", row.fuseResult ? db.equipment.find(e => e.id === row.fuseResult)?.name ?? row.fuseResult : "—"],
      ["同构体盟约", row.copiesEquipmentBonds ? "读取同一干员其余装备的盟约" :
         db.bonds.find(b => b.id === row.grantsBond)?.name ?? "—"]]) : facts([["策略类别", row.type], ["初始生命值", row.hp]]);
  return title + extra + '<p class="sub profile-copy">' + html(row.description) + "</p>" +
    (group === "bonds" ? '<p class="notice">' + html(covenantCoverage[row.id]?.[1]) + "</p>" : "") +
    fold("展开底层参数", row.effects.map((e, index) => '<article class="rule-card"><h3>' + html(e.key) +
      "</h3>" + parameterTable(e.params) + "</article>").join("") || '<p class="sub">无公开参数记录。</p>', "inspect.effects");
}

export function dataPage(db, ui, archive) {
  const view = ui.dataView;
  const coverage = coverageReport(db);
  const records = view.group === "tokens" ? Object.values(db.tokens) : db[view.group];
  const key = view.query.trim().toLowerCase();
  const rows = records.filter(row => !key || [row.name, row.id, row.branch, row.profession].some(value => String(value ?? "").toLowerCase().includes(key)));
  const chosen = rows.find(row => row.id === view.picked) ?? rows[0];
  const pageCount = Math.max(1, Math.ceil(rows.length / 20));
  const page = Math.min(view.page, pageCount - 1);
  const names = rows.slice(page * 20, page * 20 + 20).map(row =>
    '<button class="button small' + (chosen?.id === row.id ? " accent" : "") + '" data-action="data-pick" data-value="' + html(row.id) +
    '" type="button">' + (row.tier ? tierText[row.tier] + " · " : "") + html(row.name) +
    (row.level ? ' <span class="sub">Lv.' + row.level + "</span>" : "") +
    (row.quality ? ' <span class="sub">' + qualityNames[row.quality] + "</span>" : "") + "</button>").join("");
  const title = cardTitle("赛季资料与覆盖率", "data",
    '<span class="badge">序列Ⅰ · ' + html(db.meta.id) + (db.meta.patch ? " · 调整 " + html(db.meta.patch) : "") + "</span>");
  const full = coverage.counts;
  const official = db.operators.filter(row => !row.candidate);
  const counted = official.filter(row => row.verified).length;
  const summary = facts([["采集日期", db.meta.date], ["已验证干员槽位", counted + " / " + official.length],
    ["已验证初始预设计算", full.verified + " / " + official.length], ["含估算初始预设", full.estimate],
    ["待验证初始预设", full.unavailable], ["治疗／辅助", full.healing], ["映射技能与状态", coverage.mappedSkills + " / " + coverage.totalSkills],
    ["已登记盟约／装备", db.bonds.length + " / " + db.equipment.length],
    ["覆盖完整输出规则的盟约", Object.values(covenantCoverage).filter(entry => entry[0] === "输出规则").length + " / " + db.bonds.length],
    ["敌人面板", db.enemies.length],
    ["自选占位／候选", db.customSlots.length + " / " + db.operators.filter(op => op.candidate).length]]);
  const actions = '<div class="inline-controls">' + action("导入本地资料", "import-data", "", "accent small", "import") +
    action("下载资料样例", "export-data-example", "", "small", "export") + (db.imported ? action("清除本地覆盖", "reset-data", "", "small negative") : "") + "</div>";
  const types = Object.entries(dataGroups).map(([id, label]) => [id, label]);
  const selection = cardTitle("资料库", "details") + selectField("资料类别", "dataView.group", view.group, types) +
    inputField("按名称、ID 或分支搜索", "dataView.query", view.query, { type: "text", maxlength: 60, placeholder: "输入关键词" }) +
    '<p class="small-muted" style="margin-top:6px">共 ' + rows.length + " 条</p><div class=\"choice-list\">" + names + "</div>" +
    '<div class="pager">' + action("上一页", "data-page", "-1", "small") + '<span class="sub">' + (page + 1) + " / " + pageCount + "</span>" +
    action("下一页", "data-page", "1", "small") + "</div>";
  const details = chosen ? view.group === "operators" ? operatorInspection(db, chosen, view.phase, coverage) :
    otherInspection(chosen, view.group, db) : '<div class="empty">没有匹配的资料。</div>';
  const links = '<ol class="source-list">' + db.meta.sources.slice(0, 5).map((url, index) => "<li>" +
    sourceLink(url, ["赛季主页", "PRTS 盟约记录", "游戏数据基础", "赛季化帮助 v2", "盟约与特质查询"][index]) + "</li>").join("") + "</ol>";
  const gaps = [
    "自选候选按持有六星、阵营及等级规则推导。玩家可以补充或更正本地资料。",
    "大型召唤物、替身连携、跨单位增益、路径和敌人阶段机制仅部分可用。莱塔尼亚的两个召唤单位可在时间轴中启用。",
    "核对范围为当前快照的面板资料。技能、模组和盟约的效果需按具体配置查看验证与假设。",
    "时间轴采用连续事件时间和用户指定的攻击与开技延迟。静态排行榜仅统计通过验证门槛的配置。",
  ];
  const history = archive ? '<section class="card">' + cardTitle("已导入的历史结果", "details",
    '<div class="inline-controls">' + action("导出历史 CSV", "export-imported-csv", "", "small") +
    action("关闭历史结果", "clear-csv", "", "quiet square small", "x") + "</div>") +
    '<p class="sub">共 ' + (archive.length - 1) + " 条，最多显示 100 条。历史结果为只读记录。</p>" +
    tableOf(archive[0].map(value => html(value)), archive.slice(1, 101).map(record => record.map(cell => html(cell)))) + "</section>" : "";
  const markup = history + '<section class="card">' + title + summary + '<p class="sub">' +
    html([...coverage.roles].map(([id, count]) => categories[id] + " " + count).join(" · ")) + "</p>" +
    '<div style="margin-top:10px">' + actions + "</div></section>" +
    '<div class="inspect"><section class="card">' + selection + '</section><section class="card">' + details + "</section></div>" +
    '<section class="card">' + cardTitle("资料来源与待确认机制", "data") + links +
    '<ul class="source-list">' + gaps.map(gap => "<li>" + html(gap) + "</li>").join("") + "</ul></section>";
  return { markup, charts: [], csv: [["名称", "ID", "资料类别", "来源"], ...rows.map(row => [row.name, row.id, dataGroups[view.group], row.source])], pages: pageCount };
}
