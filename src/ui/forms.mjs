import { associatedBonds, equippedOperator, resolveBonds } from "../engine/season.mjs";
import { candidateSkill } from "../engine/specialist-output.mjs";
import { categories, tierText, qualityNames, statusNames } from "./state.mjs";

const paths = {
  single: '<path d="M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  compare: '<path d="M4 19v-7h4v7H4Zm6 0V5h4v14h-4Zm6 0V9h4v10h-4Z"/>',
  rank: '<path d="M4 6h12M4 12h9M4 18h6m8-8v10m-3-3 3 3 3-3"/>',
  equipment: '<path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10"/>',
  details: '<path d="M6 3h9l3 3v15H6zM9 9h6m-6 4h6m-6 4h4"/>',
  data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  save: '<path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-7h10v7"/>',
  import: '<path d="M12 15V3m-4 4 4-4 4 4M4 14v6h16v-6"/>',
  export: '<path d="M12 3v12m-4-4 4 4 4-4M4 14v6h16v-6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  chart: '<path d="M3 4v16h18M5 15l5-5 4 3 6-7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1v4l-2 1 2 1v4l3 1 1 3h6l1-3 3-1v-4l2-1-2-1V7l-3-1-1-3H9Z"/>',
};
export function icon(name) {
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (paths[name] ?? paths.single) + '</svg>';
}

export function html(value = "") {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[ch]);
}

const uiFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
export function num(value) {
  return value === Infinity ? "∞" : typeof value === "number" && Number.isFinite(value) ? uiFormat.format(value) : "—";
}

export function sourceLink(url, label = "来源") {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return "";
  return '<a target="_blank" rel="noopener noreferrer" href="' + html(url) + '">' + html(label) + "</a>";
}

export function action(label, actionName, value = "", style = "", symbol = "") {
  return '<button type="button" class="button ' + style + '" data-action="' + actionName + '" data-value="' + html(value) +
    '" title="' + html(label) + '"' + (label ? ' aria-label="' + html(label) + '"' : '') + '>' +
    (symbol ? icon(symbol) : "") + (style.includes("square") ? "" : html(label)) + '</button>';
}

export function option(value, label, current) {
  return '<option value="' + html(value) + '"' + (String(value) === String(current) ? " selected" : "") + ">" + html(label) + "</option>";
}

export function selectField(label, path, value, options, attributes = "") {
  const list = typeof options === "string" ? options : options.map(pair => option(pair[0], pair[1], value)).join("");
  return '<label class="field"><span>' + html(label) + '</span><select data-path="' + html(path) + '" aria-label="' +
    html(label) + '" ' + attributes + ">" + list + "</select></label>";
}

export function inputField(label, path, value, settings = {}) {
  let type = settings.type ?? "number";
  const attrs = type === "number" ? ' min="' + (settings.min ?? 0) + '" step="' + (settings.step ?? "any") + '"' :
    ' maxlength="' + (settings.maxlength ?? 300) + '"';
  return '<label class="field"><span>' + html(label) + '</span><input type="' + type + '" data-path="' + html(path) +
    '" aria-label="' + html(label) + '"' + attrs + (settings.max === undefined ? "" : ' max="' + settings.max + '"') +
    ' placeholder="' + html(settings.placeholder ?? "") + '" value="' + html(value) + '"></label>';
}

export function checkbox(label, path, checked) {
  return '<label class="check"><input type="checkbox" data-path="' + html(path) + '"' + (checked ? " checked" : "") +
    '><span>' + html(label) + '</span></label>';
}

export function segment(choices, path, value, wide = false) {
  return '<div class="segment' + (wide ? " wide" : "") + '">' + choices.map(([key, name]) =>
    '<button type="button" data-set="' + html(path) + '" data-value="' + html(key) + '" aria-pressed="' +
    String(value === key) + '">' + html(name) + "</button>").join("") + "</div>";
}

export function fold(label, content, id, open = false) {
  return '<details class="fold" data-fold="' + html(id) + '"' + (open ? " open" : "") + '><summary>' +
    html(label) + icon("chevron") + "</summary>" + content + "</details>";
}

export function cardTitle(name, glyph, aside = "") {
  return '<div class="card-heading"><h2>' + (glyph ? icon(glyph) : "") + html(name) + "</h2>" + aside + "</div>";
}

function operatorDisplay(op, db) {
  const backup = op.category === "backup" ? " · 补 " + (db.operators.find(row => row.id === op.replacementFor)?.name ?? op.slotId) : "";
  return tierText[op.tier] + " · " + op.name + backup;
}

const formOptionCache = new WeakMap();
function sortedOperators(db) {
  if (!formOptionCache.has(db)) {
    formOptionCache.set(db, Array.from({ length: 6 }, (_, index) =>
      db.operators.filter(op => op.tier === index + 1 && !op.candidate).map(op => [op.id, operatorDisplay(op, db)])));
  }
  return formOptionCache.get(db);
}

export function operatorOptions(db, selected) {
  const season = sortedOperators(db).map((items, i) => '<optgroup label="' + tierText[i + 1] + ' 阶">' +
    items.map(([id, label]) => option(id, label, selected)).join("") + "</optgroup>").join("");
  return season + [5, 6].map(tier => '<optgroup label="自选候选 · ' + tierText[tier] + ' 阶">' +
    db.operators.filter(op => op.candidate && op.tier === tier).map(op => option(op.id, op.name, selected)).join("") + "</optgroup>").join("");
}

export function gearFields(db, path, selection, limit, prefix = "装备") {
  const options = [["", "无装备"], ...db.equipment.filter(e => !e.consumable).map(e => [e.id,
    (tierText[e.tier] ? tierText[e.tier] + " · " : "") + e.name + " · " + qualityNames[e.quality]])];
  return '<div class="fields">' + Array.from({ length: limit }, (_, i) =>
    selectField(prefix + " " + (i + 1), path + "." + i, selection[i] ?? "", options)).join("") + "</div>";
}

export function hasAttackCadence(frame) {
  return !!frame && (frame.timing.mode === "fixed" || frame.model.script === "ammo" ||
    frame.specs.enabled && frame.model.kind !== "instant");
}

export function operatorForm(db, config, path, withGear = true) {
  const op = db.operators.find(row => row.id === config.operator);
  const state = op.states[config.state];
  const stateLabel = "精英" + state.phase + " · Lv." + state.actualLevel + " · 技能 Lv." + state.skillLevel;
  const featured = candidateSkill(op, state);
  const skillOptions = [
    ["default", featured ? "推荐计算 · " + featured.name :
      "赛季预设 · " + (state.skills.find(s => s.index === state.defaultSkill)?.name ?? "缺少资料")],
    ["none", "仅计算普攻"], ...state.skills.map(skill => [skill.id, "技能 " + (skill.index + 1) + " · " + skill.name]),
  ];
  const moduleOptions = [["default", "赛季预设" + (state.moduleLevel > 0 && state.module ?
    " · " + (op.modules.find(m => m.id === state.module)?.name ?? "缺少资料") : " · 无模组")], ["none", "无模组"],
  ...op.modules.map(item => [item.id, item.name + (item.variant ? " · " + item.variant : "")])];
  const role = '<div class="slot-info"><b>' + html(tierText[op.tier] + " 阶") + '</b><span>' + html(op.profession + "／" + op.branch) +
    '</span><span>· ' + html(categories[op.category]) + '</span></div>';
  const cultivation = db.cultivation.map((row, i) => [i, i ? "持有精英" + row.phase + " Lv." + row.level : "未启用"]);
  const growth = '<div class="fields">' +
    selectField("模组", path + ".module", config.module, moduleOptions, state.phase < 2 ? "disabled" : "") +
    selectField("模组等级", path + ".moduleRank", config.moduleRank, [["", "赛季预设"], [1, "1级"], [2, "2级"], [3, "3级"]], state.phase < 2 ? "disabled" : "") +
    selectField("实际持有养成", path + ".cultivate", config.cultivate, cultivation) +
    '<div class="fields two">' + inputField("额外信赖 %", path + ".trust", config.trust, { max: 100, step: 1 }) +
    inputField("潜能增量", path + ".potential", config.potential, { max: op.potentials.length, step: 1 }) + "</div></div>";
  const measurements = '<div class="fields two">' +
    inputField("普攻循环帧", path + ".normalFrames", config.normalFrames, { max: 3600, step: 1 }) +
    inputField("技能循环帧", path + ".skillFrames", config.skillFrames, { max: 3600, step: 1 }) +
    '</div><p class="sub">0 使用自动对齐。填入实测循环帧以覆盖攻速推算。瞬发技能可用此项定义技能 DPS 的观测窗口。固定节奏按资料结算。</p>';
  return role + '<div class="fields">' +
    selectField("选择干员", path + ".operator", config.operator, operatorOptions(db, config.operator)) +
    segment([["initial", "初始"], ["elite", "精锐"]], path + ".state", config.state, true) +
    '<div class="small-muted">' + html(stateLabel) + "</div>" +
    selectField("技能", path + ".skill", config.skill, skillOptions) + '</div>' +
    fold("模组与持有养成", growth, path + ".growth") +
    fold("实测攻击帧数", measurements, path + ".measurements") +
    (withGear ? fold("装备 · " + equippedOperator(op, config.state, config.equipment, db).length + " / " + state.slots,
      gearFields(db, path + ".equipment", config.equipment, state.slots), path + ".gear") : "");
}

export function bondEditor(db, env, path, lead, { showLineup = false } = {}) {
  const flags = resolveBonds(db, env, lead, { boardPreview: showLineup });
  const entries = Object.keys(env.bonds);
  const isManual = env.bondMode === "manual";
  const rows = entries.map(key => {
    const bond = flags.view[key];
    if (!bond) return "";
    const id = path + ".bonds." + key;
    const title = '<div class="side-row spread"><strong><i class="bond-icon"></i>' + html(bond.name) + '</strong>' +
      '<span class="small-muted">' + (bond.banned ? "难度禁用" : bond.active ? "已激活" : "未激活") + "</span>" +
      action("移除" + bond.name, "remove-bond", path + "|" + key, "quiet square small", "x") + "</div>";
    const count = isManual ? inputField("人数", id + ".count", env.bonds[key].count, { step: 1 }) :
      '<div class="field"><span>人数</span><b class="nums">' + bond.activation + "</b></div>";
    return '<div class="bond-input" data-bond="' + key + '">' + title + '<div class="fields ' +
      (bond.stackable ? "three" : "") + '">' + count +
      (bond.stackable ? inputField("永久层数", id + ".permanent", env.bonds[key].permanent, { step: 1 }) +
        inputField("临时层数", id + ".temporary", env.bonds[key].temporary, { step: 1 }) : "") + "</div></div>";
  }).join("");
  const lineup = env.lineup.map((item, i) => {
    const pathRow = path + ".lineup." + i;
    return '<div class="config-row">' +
      selectField("干员", pathRow + ".operator", item.operator, operatorOptions(db, item.operator)) +
      selectField("晋升", pathRow + ".state", item.state, [["initial", "初始"], ["elite", "精锐"]]) +
      selectField("位置", pathRow + ".bench", item.bench ? "yes" : "no", [["no", "战场"], ["yes", "整备"]]) +
      action("删除阵容干员", "remove-lineup", path + "|" + i, "quiet square small", "x") + "</div>" +
      fold("阵容装备", gearFields(db, pathRow + ".equipment", item.equipment ?? [],
        db.operators.find(op => op.id === item.operator)?.states[item.state].slots ?? 2), pathRow + ".gear");
  }).join("");
  const isBoard = env.stackPlan?.boardOnly;
  const list = isManual && !showLineup ? "" : '<div class="rule-card"><p class="sub">' +
    (isBoard ? "已放置的干员计入战场。远见、奇迹与投资人也统计整备区。" : "计算对象默认计入战场。远见、奇迹与投资人也统计整备区。") + '</p>' +
    lineup + (flags.warnings.length ? '<p class="notice">' + html(flags.warnings.join(" · ")) + "</p>" : "") + action("添加阵容干员", "add-lineup", path, "small accent", "plus") +
    "<p class=\"small-muted\">激活 " + flags.activeCount + " 项 · 精锐 " + flags.elite + " 人</p></div>";
  const options = [["", "添加盟约…"], ...db.bonds.filter(bond => !entries.includes(bond.id)).map(bond => [bond.id, bond.name])];
  const modeText = isManual ? "理论配置 · 人数和层数分别设置。" : isBoard ?
    "阵容计算 · 棋盘装备判定参战干员的盟约，伤害装备在单干员配置中设置。" :
    "阵容计算 · 录入永久与临时层数。计算对象已在战场时，该行使用干员配置中的装备。";
  return segment([["manual", "手动理论"], ["lineup", "阵容计算"]], path + ".bondMode", env.bondMode, true) +
    '<p class="sub" style="margin-top:7px">' + modeText + '</p>' + list + rows +
    '<div style="margin-top:10px">' + selectField("添加盟约", path + ".addBond", "", options) + "</div>" +
    fold("难度与策略", '<div class="fields">' +
      selectField("作战难度", path + ".difficulty", env.difficulty, [["", "自定义环境"], ...db.modes.map(m => [m.id, m.name])]) +
      selectField("策略", path + ".strategy", env.strategy, [["", "无策略"], ...db.strategies.map(s =>
        [s.id, s.name + " · " + (s.description.match(/^【([^】]+)】/)?.[1] ?? "策略")])]) + "</div>", path + ".strategySettings");
}

export function enemyEditor(db, env, path) {
  const enemy = env.enemy;
  const ePath = path + ".enemy";
  const record = db.enemies.find(row => row.id === env.enemyId);
  const list = option("", "自定义敌人", env.enemyId) +
    [true, false].map(boss => '<optgroup label="' + (boss ? "赛季领袖" : "特训与悬赏 · 图鉴基础值") + '">' +
      db.enemies.filter(row => !!row.boss === boss).map(row => option(row.id,
        row.name + (row.hidden ? " · 隐秘核心" : "") + (row.level || row.scope === "template-base" ? " · Lv." + row.level : ""), env.enemyId)).join("") +
      "</optgroup>").join("");
  return '<div class="fields">' +
    selectField("敌人预设", path + ".enemyId", env.enemyId, list) +
    (record ? '<p class="small-muted">' + (record.scope === "season-boss-base" ? "赛季领袖 · 基础抗性" : record.userImported ? "本地资料 · 未验证" : "图鉴基础面板 · 可手动修订") +
      " · " + sourceLink(record.source) + "</p>" : "") +
    '<div class="fields two">' + inputField("防御力", ePath + ".def", enemy.def) +
    inputField("法术抗性", ePath + ".res", enemy.res, { max: 100 }) + "</div>" +
    '<div class="fields two">' + inputField("目标数", ePath + ".targets", enemy.targets, { min: 1, max: 24, step: 1 }) +
    inputField("距离（格）", ePath + ".distance", enemy.distance, { max: 30 }) + "</div></div>" +
    fold("异常、血量与抗性", '<div class="fields two">' +
      selectField("异常状态", ePath + ".status", enemy.status, Object.entries(statusNames)) +
      inputField("生命值", ePath + ".hp", enemy.hp) +
      inputField("重量等级", ePath + ".weight", enemy.weight, { min: -10, max: 100, step: 1, placeholder: "未指定" }) +
      inputField("剑气判定生命值", ePath + ".ordinaryHp", enemy.ordinaryHp, { placeholder: "留空取常规值" }) +
      inputField("脆弱比例", ePath + ".frail", enemy.frail, { max: 10 }) +
      inputField("减伤比例", ePath + ".reduction", enemy.reduction, { max: 1 }) +
      inputField("元素抗性", ePath + ".elementRes", enemy.elementRes, { max: 100 }) +
      inputField("损伤抵抗", ePath + ".injuryRes", enemy.injuryRes, { max: 100 }) +
      '</div><div class="fields two">' + checkbox("飞行单位", ePath + ".airborne", enemy.airborne) +
      checkbox("领袖单位", ePath + ".boss", enemy.boss) +
      checkbox("精英单位", ePath + ".elite", enemy.elite) +
      checkbox("免疫沉睡", ePath + ".sleepImmune", enemy.sleepImmune) + checkbox("免疫恐惧", ePath + ".fearImmune", enemy.fearImmune) +
      checkbox("免疫浮空", ePath + ".levitateImmune", enemy.levitateImmune) + checkbox("免疫冻结", ePath + ".frozenImmune", enemy.frozenImmune) + checkbox("无敌", ePath + ".immune", enemy.immune) + "</div>",
      path + ".enemyAdvanced");
}

export function assumptionEditor(env, path) {
  const a = env.assumptions;
  const ap = path + ".assumptions.";
  const fields = (inputs) => '<div class="fields two">' + inputs.map(([key, label, setting]) =>
    inputField(label, ap + key, a[key], setting)).join("") + "</div>";
  const combat = selectField("战斗逻辑帧率", ap + "fps", a.fps,
    [[20, "20 帧／秒 · 规程领袖回合"], [30, "30 帧／秒 · 训练或常规回合"]]) + fields([
    ["deployAt", "部署时间 (s)"], ["enterAt", "入场时间 (s)"], ["firstAttack", "起手延迟 (s)"],
    ["hitGap", "多段间隔 (s)", { max: 1 }], ["castDelay", "自动开技延迟 (s)"], ["incomingEvery", "受击间隔 (s)"],
    ["seed", "随机种子", { step: 1, max: 4294967295 }], ["blocked", "阻挡目标数", { step: 1, max: 24 }],
  ]) + checkbox("有限血量", ap + "finiteHp", a.finiteHp) + checkbox("击倒后 1 秒刷新", ap + "repeatEnemy", a.repeatEnemy);
  const team = fields([["deployCount", "队伍部署次数", { step: 1 }], ["swallowedAtk", "吞噬基础攻击力"],
    ["alliesSameBond", "同盟约其他干员", { step: 1 }], ["teamCasts", "队友开技预设次", { step: 1 }],
    ["allyDefeats", "队友已倒地数", { step: 1 }], ["allyExtraSp", "外部初始技力"],
    ["nearbyAllies", "周围友方单位", { step: 1, max: 20 }],
    ["signedHammerTypes", "在场特殊重锤种类", { max: 5, step: 1 }]]) +
    selectField("灵巧相邻条件", ap + "agileNear", String(a.agileNear), [["0", "无覆盖"], ["1", "周围四格"], ["2", "周围八格"]]) +
    checkbox("已在流沙地面内", ap + "sandContact", a.sandContact) +
    checkbox("已触发突袭迁移", ap + "raidLanded", a.raidLanded) +
    checkbox("一个乐部在场", ap + "orchestra", a.orchestra) +
    checkbox("时间轴模拟莱塔尼亚／耶拉召唤", ap + "covenantSummons", a.covenantSummons) +
    checkbox("深海猎人在范围内", ap + "abyssalAlly", a.abyssalAlly) +
    checkbox("海嗣与干员范围重叠", ap + "summonOverlap", a.summonOverlap) +
    checkbox("起始已受到伤害", ap + "damageTaken", a.damageTaken);
  const special = fields([
    ["degenFinalDelay", "锏 S3 末段延迟 (s)", { min: 0.05, max: 3 }],
    ["leiziTiles", "司霆惊蛰 可落雷地块数", { min: 1, max: 40, step: 1 }],
    ["leiziDirections", "司霆惊蛰 S1 每目标命中方向数", { min: 1, max: 3, step: 1 }],
    ["leiziCurrentHits", "司霆惊蛰 S3 命中目标的电流数", { min: 0, max: 4, step: 1 }],
    ["leiziCurrentRepeats", "司霆惊蛰 S3 每道电流命中次数", { min: 1, max: 6, step: 1 }],
    ["aglnaGlideDelay", "予愿安洁莉娜 S2 滑翔弹道延迟 (s)", { min: 0, max: 1 }],
    ["wisdelSummons", "魂灵之影可接敌上限", { min: 0, max: 3, step: 1 }],
    ["waveHits", "塔露拉每波簇火命中数", { min: 1, max: 13, step: 1 }],
    ["initialEnergy", "维伊／黑键静态首轮或部署存能", { min: 0, max: 9, step: 1 }],
    ["trapHits", "黑键每次部署可引爆的残影数", { min: 0, max: 5, step: 1 }],
    ["actorHpRatio", "干员剩余生命比例", { min: 0, max: 1, step: 0.01 }],
    ["targetHpRatio", "目标剩余生命比例", { min: 0, max: 1, step: 0.01 }],
    ["burnBreakAt", "外部灼燃爆发秒数（-1 关闭）", { min: -1, max: 900, step: 0.1 }],
    ["priorDefeats", "夕已完成的击倒数", { min: 0, step: 1 }],
    ["kaltonContact", "莫菲丝 可接敌卡尔顿上限", { min: 0, max: 7, step: 1 }],
    ["kaltonStarting", "莫菲丝 战斗开始时已有卡尔顿", { min: 0, max: 4, step: 1 }],
    ["kaltonWaltz", "莫菲丝 初始圆舞曲层数", { min: 0, max: 18, step: 1 }],
    ["morphStars", "莫菲丝 S1 初始星星", { min: 0, max: 5, step: 1 }],
    ["morphIncomingDamage", "莫菲丝 每次受击的转移前伤害", { min: 0 }],
    ["tailorTypes", "裁度 随机异常种类数（0 关闭估算）", { min: 0, max: 8, step: 1 }],
    ["sakikoNotes", "丰川祥子场上其他颂乐音符", { min: 0, max: 12, step: 1 }],
    ["hoshiCloseAt", "斩业星熊 S3 提前停技秒数（0 自然结束）", { min: 0, max: 32 }],
    ["hoshiShieldHits", "斩业星熊 S2 每个目标飞盾命中数", { min: 0, max: 12, step: 1 }],
    ["clemLaunchDelay", "克莱门莎 S2 放逐舱飞行秒数", { min: 0, max: 1.5 }],
    ["clemVortexAt", "克莱门莎 S2 漩涡首次命中秒数（-1 关闭）", { min: -1, max: 16 }],
  ]) + '<div class="fields two">' +
    checkbox("司霆惊蛰 S2 计入开技落雷叠层", ap + "leiziOpeningStacks", a.leiziOpeningStacks) +
    checkbox("莫菲丝 S2 惊醒范围覆盖所有敌人", ap + "morphCluster", a.morphCluster) +
    checkbox("莫菲丝 攻击目标由卡尔顿阻挡", ap + "kaltonBlocked", a.kaltonBlocked) +
    checkbox("新约能天使 S2 成功偷取攻速", ap + "angel2Steal", a.angel2Steal) +
    checkbox("新约能天使 S3 首轮投递命中", ap + "angel2Delivery", a.angel2Delivery) +
    checkbox("丰川祥子 S2 使用风琴音色", ap + "sakikoOrgan", a.sakikoOrgan) +
    checkbox("丰川祥子 S2 处于 Fever", ap + "sakikoFever", a.sakikoFever) +
    checkbox("另有狙击干员在场", ap + "sniperAlly", a.sniperAlly) +
    checkbox("雪猎目标不移动", ap + "stillTarget", a.stillTarget) +
    checkbox("允许黄金盟誓、打字机或耀阳接敌", ap + "seasonToken", a.seasonToken) +
    checkbox("打字机邻近鸿雪", ap + "writerAdjacent", a.writerAdjacent) +
    checkbox("目标在鸿雪正前三格", ap + "closeLine", a.closeLine) +
    checkbox("目标来自真言最近入口", ap + "mantraEntrance", a.mantraEntrance) +
    checkbox("目标持续处于烛煌灼烧地段", ap + "blazeTerrain", a.blazeTerrain) +
    checkbox("目标在远牙普攻范围外的正前方", ap + "farLine", a.farLine) +
    checkbox("目标在奥斯塔正前一排", ap + "frontRow", a.frontRow) +
    checkbox("灵知／薇薇安娜／重岳 S1 等到蓄满再开技", ap + "chargedSkill", a.chargedSkill) +
    checkbox("场上有海怪（艾丽妮）", ap + "seabornEnemy", a.seabornEnemy) + "</div>";
  const splash = selectField("无坐标时的站位", ap + "splashLayout", a.splashLayout,
    [["default", "沿用干员预设"], ["cluster", "完全聚团"], ["spread", "完全散开"]]) +
    inputField("敌人坐标（格）", ap + "splashPositions", a.splashPositions,
      { type: "text", maxlength: 450, placeholder: "0,0 / 0.8,0 / 1.6,0" }) +
    fields([["splashEligible", "可直接选中的前 N 个敌人（0 全部）", { max: 24, step: 1 }],
      ["splashCollision", "维什戴尔 榴弹受击半径（格）", { max: 5, step: 0.05 }]]) +
    checkbox("维什戴尔 静态开打前已有残影", ap + "wisdelPriorMarks", a.wisdelPriorMarks) +
    '<p class="sub">按索敌顺序逐个填写坐标，数量与敌人配置一致。坐标表覆盖聚团或散开预设。</p>';
  const support = selectField("塞雷娅 · 钙质化", ap + "sariaLevel", a.sariaLevel,
    [[0, "关闭"], ...Array.from({ length: 10 }, (_, i) =>
      [i + 1, i < 7 ? "等级 " + (i + 1) : "专精 " + (i - 6)])]) +
    fields([["sariaStart", "钙质化开启时间 (s)"], ["sariaTargets", "覆盖前 N 个敌人（0 全部）", { max: 24, step: 1 }]]) +
    selectField("凛御银灰 · 胜利的远景", ap + "silverState", a.silverState,
      [["", "关闭"], ["initial", "初始 · 20% 脆弱"], ["elite", "精锐 · 25% 脆弱"]]) +
    fields([["silverStart", "胜利的远景开启时间 (s)"], ["silverFirstHit", "丹增首击延迟 (s)", { max: 48 }],
      ["silverHitFrames", "丹增命中间隔（帧）", { min: 1, max: 3600, step: 1 }],
      ["silverTargets", "命中前 N 个敌人（0 全部）", { max: 24, step: 1 }]]) +
    '<p class="sub">静态值根据快照时刻判定覆盖。时间轴模拟一轮增幅。丹增仅施加脆弱，友方伤害和治疗不计入受益者输出。</p>';
  const mods = fields([["atkFlat", "攻击直接加算", { min: -1000000 }], ["atkRate", "攻击直接乘算比例", { min: -1 }],
    ["atkFinalAdd", "攻击最终加算", { min: -1000000 }], ["atkFactor", "攻击最终乘算倍率"],
    ["aspdAdd", "攻速加算", { min: -1000 }], ["speedScale", "攻速最终倍率"],
    ["damageFactor", "伤害倍率"], ["defDown", "固定减防"], ["resDown", "固定减抗"],
    ["defDownRate", "减防比例", { max: 1 }], ["resDownRate", "减抗比例", { max: 1 }],
    ["defPen", "固定物理穿透"], ["resPen", "固定法术穿透"],
    ["defPenRate", "物穿比例", { max: 1 }], ["resPenRate", "法穿比例", { max: 1 }]]);
  const sources = (env.external ?? []).map((source, i) => {
    const externalPath = path + ".external." + i;
    return '<div class="rule-card"><div class="side-row spread"><b>来源 ' + (i + 1) + "</b>" +
      action("删除来源", "remove-external", path + "|" + i, "quiet small square", "x") + '</div><div class="fields two">' +
      inputField("名称", externalPath + ".name", source.name, { type: "text", maxlength: 40 }) +
      selectField("分类", externalPath + ".kind", source.kind, [["environment", "环境"], ["summon", "召唤物"]]) +
      selectField("伤害类型", externalPath + ".type", source.type, [["physical", "物理"], ["arts", "法术"], ["true", "真实"], ["element", "元素"]]) +
      inputField("固定基础伤害", externalPath + ".fixed", source.fixed) +
      inputField("间隔 (s)", externalPath + ".every", source.every, { min: 0.05 }) +
      inputField("开始时间 (s)", externalPath + ".start", source.start) + "</div></div>";
  }).join("");
  return fields([["seconds", "战斗时间 (s)", { min: 1, max: 900 }], ["snapshot", "静态快照 (s)", { max: 900 }]]) +
    fold("时间轴时间与目标设置", combat, path + ".timelineSettings") +
    fold("队伍与站位参数", team, path + ".teamSettings") +
    fold("多目标溅射站位", splash, path + ".splashSettings") +
    fold("友方增幅技能", support, path + ".supportSkills") +
    fold("专属机制参数", special, path + ".operatorMechanics") +
    fold("自定义属性及穿透", mods, path + ".modifiers") +
    fold("独立伤害来源", '<p class="sub">填写召唤物或环境的基础伤害与频率，用于累计伤害。</p>' + sources +
      action("添加独立来源", "add-external", path, "small", "plus"), path + ".externalSettings");
}

export function environmentCards(db, env, path, config) {
  const op = config && db.operators.find(item => item.id === config.operator);
  const equipment = op ? equippedOperator(op, config.state, config.equipment, db) : [];
  const lead = op ? { op, stateKey: config.state, equipment, bondIds: associatedBonds(op.states[config.state], equipment) } : null;
  return '<section class="card">' + cardTitle("盟约配置", "equipment") + bondEditor(db, env, path, lead) + "</section>" +
    '<section class="card">' + cardTitle("敌人配置", "target") + enemyEditor(db, env, path) + "</section>" +
    '<section class="card">' + cardTitle("战斗参数", "clock") + assumptionEditor(env, path) + "</section>";
}
