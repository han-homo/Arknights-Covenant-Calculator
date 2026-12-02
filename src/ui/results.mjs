import { calculate, readMetric, SUPPORT } from "../engine/timeline.mjs";
import { DAMAGE_LABELS } from "../engine/rules.mjs";
import { action, cardTitle, fold, gearFields, hasAttackCadence, html, icon, inputField, num, selectField, segment, sourceLink } from "./forms.mjs";
import { categories, metricNames, parseLayers, tierText } from "./state.mjs";
import { chartPalette } from "./charts.mjs";

const graphLabels = {
  bondDps: "盟约层数—DPS", bondAtk: "盟约层数—攻击力", def: "防御力—DPS", res: "法抗—DPS",
  time: "战斗时间—累计伤害", mix: "伤害构成",
};
export const rankPageSize = 25;

export function supportBadge(report) {
  return '<span class="badge ' + html(report.status) + '">' + html(SUPPORT[report.status]) + "</span>";
}
const formatNullable = (value, suffix = "") => value === null || value === undefined ? "—" : num(value) + suffix;
const tableCell = value => '<td class="num">' + num(value) + "</td>";

export function resultHero(report, { showSkillHit = false } = {}) {
  if (!report.op || !report.normal) return '<section class="card empty">' + html(report.messages.join("；")) + "</section>";
  const { op, ctx, normal, skill } = report;
  const observedSkill = ctx.skill.elementAmmo && report.timeline?.activeDps != null;
  const metricLabel = observedSkill ? "观测" : report.timeline ? "静态" : "";
  const cards = [
    ["最终攻击力", normal.atk], ["普通 DPS", normal.dps],
    [metricLabel + "技能 DPS", skill?.dps],
    [metricLabel + "全周期 DPS", report.cycleDps],
  ];
  const info = [
    ["攻速／普攻间隔", formatNullable(normal.aspd) + " / " +
      (hasAttackCadence(normal.frame) ? formatNullable(normal.frame.timing.frames, " 帧") : "—")],
    ["普攻单次伤害", formatNullable(normal.hit)],
    ...(showSkillHit ? [["技能期间单次伤害", formatNullable(skill?.hit)]] : []),
    ["单次技能总伤害", formatNullable(skill?.damage)],
    [num(report.seconds) + " 秒累计伤害", formatNullable(report.cumulative)],
  ];
  const targetText = ctx.enemy.targets > 1 ? '<span> · ' + ctx.enemy.targets + '个目标</span>' : "";
  const extraBonds = Object.values(ctx.bonds.view).filter(bond => ctx.bondIds.has(bond.id) && !ctx.state.bonds.includes(bond.id))
    .map(bond => bond.name + "（" + (bond.banned ? "难度禁用" : bond.active ? "已激活" : "未激活") + "）");
  const equipmentBonds = extraBonds.length ? '<p class="sub equipment-bonds">装备追加盟约 · ' +
    html(extraBonds.join("、")) + "</p>" : "";
  const top = '<div class="hero-title"><div class="side-row"><span class="operator-tile">' + icon("target") +
    '</span><div><h2 class="hero-name">' + html(op.name) + '</h2><div class="hero-label">' +
    html(tierText[op.tier] + " 阶 · " + op.profession + "／" + op.branch + " · " + (ctx.stateKey === "elite" ? "精锐" : "初始")) +
    targetText + "</div></div></div>" + supportBadge(report) + "</div>";
  return '<section class="card hero-card">' + top + equipmentBonds + '<div class="kpis">' +
    cards.map(([label, value], i) => '<article class="kpi' + (i === 3 ? " highlight" : "") + '"><span>' +
      html(label) + "</span><b>" + num(value) + "</b></article>").join("") +
    '</div><div class="metrics' + (showSkillHit ? " with-skill-hit" : "") + '">' +
    info.map(([label, value]) => '<div class="metric"><span>' + html(label) +
      "</span><b>" + html(value) + "</b></div>").join("") + "</div>" +
    (!report.messages.length ? "" : '<div class="notice">' + html(report.messages[0]) +
      (report.messages.length > 1 ? action("查看计算明细", "tab", "details", "small quiet") : "") + "</div>") + "</section>";
}

function defaultLineSeries(points, view) {
  const names = view === "bondAtk" ? ["普攻面板", "技能面板"] : ["普通 DPS", "技能 DPS", "全周期 DPS"];
  return names.map((name, index) => ({ name, color: chartPalette[index], shade: index === 0,
    values: points.map(([x, data]) => ({ x, y: view === "bondAtk" ?
      [data.normal?.atk, data.skill?.atk][index] : [data.normal?.dps, data.skill?.dps, data.cycleDps][index] })) }));
}

function drawBarOptions(label, labels, values, yUnit) {
  return { label, bars: true, yUnit, series: labels.map((name, index) => ({
    name, color: chartPalette[index % chartPalette.length], values: [{ x: index, y: values[index] }],
  })) };
}

function chartForSingle(db, ui, report) {
  const { config, env, graph, graphBond, graphLayers } = ui;
  const snapshot = { ...env, analysisMode: "static" };
  let spec;
  let note;
  let controls = "";
  if (graph === "time") {
    spec = { label: "战斗时间与累计伤害", xUnit: "秒", yUnit: "伤害",
      series: [{ name: "主目标", shade: true, values: (report.curve ?? []).map(point => ({ x: point.t, y: point.damage })) }] };
    if (env.enemy.targets > 1) spec.series.push({ name: "全部目标", values: (report.curve ?? []).map(point => ({ x: point.t, y: point.total })) });
    note = env.analysisMode === "timeline" ? "事件时间轴 · 固定随机种子" : "静态累计 · 按充能、技能和停机时间积分";
  } else if (graph === "mix") {
    const totals = new Map();
    const rows = (report.composition ?? []).filter(row => row.type !== "injury");
    for (const row of rows) totals.set(row.type, (totals.get(row.type) ?? 0) + row.amount);
    const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
    spec = drawBarOptions("伤害构成", [...totals.keys()].map(key => DAMAGE_LABELS[key]), [...totals.values()],
      env.analysisMode === "timeline" ? "伤害" : "DPS");
    const injury = report.timeline?.injury ?? (report.composition ?? []).filter(row => row.type === "injury").reduce((sum, row) => sum + row.amount, 0);
    const types = [...totals].map(([type, amount]) => DAMAGE_LABELS[type] + " " + (total ? num(amount / total * 100) : "0") + "%");
    note = (env.analysisMode === "timeline" ? "全时间轴" : "普通攻击稳态 · 全部目标") +
      (types.length ? " · " + types.join("／") : "") + (injury ? " · 元素损伤 " + num(injury) : "");
  } else {
    const bond = db.bonds.find(b => b.id === graphBond);
    const isBond = graph.startsWith("bond");
    const key = graph === "def" ? "def" : "res";
    const maxDef = Math.max(1500, Math.ceil(env.enemy.def / 100) * 200);
    const xs = isBond ? parseLayers(graphLayers) :
      graph === "res" ? Array.from({ length: 21 }, (_, i) => i * 5) : Array.from({ length: 21 }, (_, i) => i * maxDef / 20);
    const series = xs.map(x => {
      const input = isBond ? { ...snapshot, bonds: { ...env.bonds, [graphBond]: {
        count: env.bonds[graphBond]?.count ?? 0, permanent: x, temporary: env.bonds[graphBond]?.temporary ?? 0,
      } } } : { ...snapshot, enemy: { ...env.enemy, [key]: x } };
      return [x, calculate(db, config, input, { fast: true })];
    });
    spec = { label: graphLabels[graph], yUnit: graph === "bondAtk" ? "攻击力" : "DPS",
      xUnit: isBond ? "层" : graph === "def" ? "防御力" : "法术抗性", series: defaultLineSeries(series, graph) };
    const state = report.ctx?.bonds.view[graphBond];
    note = isBond ? (bond?.name ?? "盟约") + " · " + (state?.activation ?? 0) + " 人 · " + (state?.active ? "已激活" : "未激活") +
      " · 仅扫描永久层数" : "保持干员和盟约不变，扫描敌人面板";
    if (isBond) controls = '<div class="inline-controls">' +
      selectField("曲线盟约", "graphBond", graphBond, db.bonds.filter(b => b.stackable).map(b => [b.id, b.name])) +
      inputField("层数采样点", "graphLayers", graphLayers, { type: "text", placeholder: "0, 25, 50, 100" }) + "</div>";
  }
  return { spec, note, controls };
}

export function singlePage(db, ui) {
  const report = calculate(db, ui.config, ui.env);
  const result = chartForSingle(db, ui, report);
  const buttons = Object.entries(graphLabels).map(([key, label]) => '<button data-set="graph" data-value="' +
    key + '" aria-pressed="' + (ui.graph === key) + '" type="button">' + html(label) + "</button>").join("");
  const summary = [
    ["普攻", report.normal?.hit, report.normal?.dps, report.normal?.totalDps, null],
    [report.ctx?.source?.name ?? "技能", report.skill?.hit, report.skill?.dps, report.skill?.totalDps, report.skill?.damage],
    ["全周期", null, report.cycleDps, report.totalCycleDps, null],
    [num(report.seconds) + " 秒累计", report.cumulative, null, null, report.multi],
  ];
  if (report.skill?.duration === Infinity) summary[1][0] += "（持续）";
  if (report.skill?.hitPhases) summary[1][0] += "（单次伤害取前半段）";
  if (report.timeline && !(report.ctx.skill.elementAmmo && report.timeline.activeDps != null)) summary.push(["时间轴首个技能窗口", report.timeline.firstActiveHit, report.timeline.activeDps,
    report.timeline.firstEnd > report.timeline.firstCast ? report.timeline.firstActiveTotal / (report.timeline.firstEnd - report.timeline.firstCast) : null,
    report.timeline.firstActiveDamage]);
  const table = '<section class="card">' + cardTitle("输出汇总", "details",
    action("计算明细", "tab", "details", "small")) + '<div class="table-wrap"><table><thead><tr>' +
    ["输出窗口", "单体伤害", "单体 DPS", "多目标 DPS", "窗口总伤害"].map((t, i) => '<th class="' + (i ? "num" : "") + '">' + t + "</th>").join("") +
    '</tr></thead><tbody>' + summary.map(([label, ...values]) => "<tr><td>" + html(label) + "</td>" +
      values.map(tableCell).join("") + "</tr>").join("") + "</tbody></table></div></section>";
  const chart = '<section class="card chart-card"><div class="card-heading"><div class="chart-header-copy"><h2>' + icon("chart") +
    html(graphLabels[ui.graph]) + '</h2><p class="sub">' + html(result.note) + '</p></div></div>' +
    '<div class="chart-tabs" aria-label="图表类型">' + buttons + '</div><div class="plot-root" id="single-plot"></div>' +
    '<div class="chart-footer"><p class="sub">点击图例切换曲线，悬停查看数值。</p>' + result.controls + "</div></section>";
  const normalTiming = hasAttackCadence(report.normal?.frame) ? report.normal.frame.timing : null;
  const skillTiming = hasAttackCadence(report.skill?.frame) ? report.skill.frame.timing : null;
  const csv = [["干员", "状态", "技能", "可信度", "攻击力", "攻速", "普攻单次", "普攻DPS", "技能DPS",
    "单次技能总伤害", "全周期DPS", "累计伤害", "多目标累计", "战斗时间",
    "普攻循环帧", "普攻每秒次数", "技能循环帧", "技能每秒次数"],
  [report.op?.name, ui.config.state, report.ctx?.source?.name, SUPPORT[report.status], report.normal?.atk, report.normal?.aspd,
    report.normal?.hit, report.normal?.dps, report.skill?.dps, report.skill?.damage, report.cycleDps, report.cumulative, report.multi, report.seconds,
    normalTiming?.frames, normalTiming?.perSecond, skillTiming?.frames, skillTiming?.perSecond]];
  return { markup: resultHero(report, { showSkillHit: true }) + chart + table, charts: [["single-plot", result.spec, "single-" + ui.graph]], csv };
}

export function comparisonPage(db, ui) {
  const results = ui.compare.rows.map((row, index) => {
    const report = calculate(db, row.config, row.own ? row.env : ui.env);
    return { report, label: (report.op?.name ?? "缺少资料") + " · " + (index + 1), own: row.own };
  });
  const series = results.map(({ report, label }, i) => ({ name: label, color: chartPalette[i], shade: i === 0,
    values: (report.curve ?? []).map(point => ({
      x: point.t, y: ui.compare.series === "dps" ? point.t > 0 ? point.damage / point.t : 0 : point.damage,
    })) }));
  const bars = drawBarOptions("干员输出比较", results.map(row => row.label),
    results.map(row => readMetric(row.report, ui.compare.metric)), metricNames[ui.compare.metric]);
  const table = '<section class="card">' + cardTitle("对比结果", "details") + '<div class="table-wrap"><table><thead><tr>' +
    '<th>干员</th><th>环境</th><th>可信度</th><th class="num">普攻 DPS</th><th class="num">技能 DPS</th><th class="num">全周期 DPS</th><th class="num">累计伤害</th></tr></thead><tbody>' +
    results.map(({ report, label, own }) => '<tr><td>' + html(label) + '</td><td>' + (own ? "独立" : "共享") +
      '</td><td>' + supportBadge(report) + '</td>' + Object.keys(metricNames).map(metric => tableCell(readMetric(report, metric))).join("") +
      "</tr>").join("") + "</tbody></table></div></section>";
  const time = '<section class="card chart-card">' + cardTitle("输出时间曲线", "chart",
    segment([["damage", "累计伤害"], ["dps", "平均 DPS"]], "compare.series", ui.compare.series)) +
    '<div class="plot-root" id="compare-plot"></div></section>';
  const histogram = '<section class="card chart-card">' + cardTitle("输出指标比较", "compare",
    selectField("排序指标", "compare.metric", ui.compare.metric, Object.entries(metricNames))) +
    '<div class="plot-root" id="compare-bars"></div></section>';
  return { markup: time + histogram + table,
    charts: [["compare-plot", { label: "多干员比较曲线", xUnit: "秒", yUnit: ui.compare.series === "dps" ? "DPS" : "伤害", series }, "compare-time"],
      ["compare-bars", bars, "compare-bar"]],
    csv: [["干员", "环境", "可信度", ...Object.values(metricNames)], ...results.map(({ report, label, own }) =>
      [label, own ? "独立" : "共享", SUPPORT[report.status], ...Object.keys(metricNames).map(metric => readMetric(report, metric))])] };
}

export function rankControls(db, ui) {
  const f = ui.rank;
  return '<div class="fields">' +
    selectField("盟约筛选", "rank.bond", f.bond, [["", "全部盟约"], ...db.bonds.map(b => [b.id, b.name])]) +
    selectField("职业", "rank.profession", f.profession, [["", "全部职业"],
      ...[...new Set(db.operators.map(op => op.profession))].map(name => [name, name])]) +
    selectField("调配等阶", "rank.tier", f.tier, [["", "Ⅰ至Ⅵ阶"], ...tierText.slice(1).map((label, i) => [i + 1, label + " 阶"])]) +
    segment([["initial", "初始"], ["elite", "精锐"]], "rank.state", f.state, true) +
    selectField("排序指标", "rank.metric", f.metric, Object.entries(metricNames)) +
    (f.bond ? inputField("手动激活人数", "rank.count", f.count, { step: 1 }) +
      inputField("比较永久层数", "rank.levels", f.levels, { type: "text" }) : "") + "</div>";
}

export function rankingPage(db, ui) {
  const { env, rank } = ui;
  const levels = rank.bond ? parseLayers(rank.levels) : [null];
  const rows = [];
  let excluded = 0;
  let treatment = 0;
  const eligible = db.operators.filter(op => !op.candidate &&
    (!rank.tier || +rank.tier === op.tier) && (!rank.profession || op.profession === rank.profession) &&
    (!rank.bond || rank.bond === "suntShip" && rank.state === "elite" || op.states[rank.state].bonds.includes(rank.bond)));
  const rejected = [];
  for (const op of eligible) {
    for (const levelsNow of levels) {
      const scenario = { ...env, analysisMode: "static", bonds: { ...env.bonds } };
      if (rank.bond) scenario.bonds[rank.bond] = { count: rank.count, permanent: levelsNow,
        temporary: env.bonds[rank.bond]?.temporary ?? 0 };
      const config = { operator: op.id, state: rank.state, skill: "default", module: "default", equipment: [] };
      const report = calculate(db, config, scenario, { fast: true, cumulative: ui.rank.metric === "cumulative" });
      if (report.status === "healing") {
        if (levelsNow === levels[0]) treatment++;
      } else if (report.status !== "verified" || !Number.isFinite(readMetric(report, rank.metric))) {
        if (levelsNow === levels[0]) {
          excluded++;
          rejected.push([op.name, report.messages[0] || "所选指标缺少经验证的计算"]);
        }
      } else rows.push({ report, levelsNow });
    }
  }
  rows.sort((a, b) => readMetric(b.report, rank.metric) - readMetric(a.report, rank.metric) ||
    a.report.op.name.localeCompare(b.report.op.name, "zh-CN") || (a.levelsNow ?? 0) - (b.levelsNow ?? 0));
  const pages = Math.max(1, Math.ceil(rows.length / rankPageSize));
  const page = Math.min(rank.page, pages - 1);
  const pageRows = rows.slice(page * rankPageSize, (page + 1) * rankPageSize);
  const titles = ["名次", "干员", "阶", "盟约层数", ...Object.entries(metricNames).map(([key, label]) =>
    '<button type="button" data-set="rank.metric" data-value="' + key + '" aria-pressed="' + (rank.metric === key) + '">' + label + "</button>")];
  const renderRows = pageRows.map(({ report, levelsNow }, index) => '<tr><td>' + (page * rankPageSize + index + 1) +
    "</td><td>" + html(report.op.name) + ' <span class="small-muted">' + html(categories[report.op.category]) +
    "</span></td><td>" + tierText[report.op.tier] + "</td>" + tableCell(levelsNow) +
    Object.keys(metricNames).map(metric => tableCell(readMetric(report, metric))).join("") + "</tr>").join("");
  const info = '<p class="sub">静态理论 · 无额外装备 · 赛季预设技能与模组 · ' + rows.length +
    " 条可排序结果 · " + excluded + " 条配置待核对 · " + treatment + " 条治疗／辅助记录</p>";
  const pager = '<div class="pager">' + action("上一页", "rank-page", "-1", "small") +
    "<span class=\"sub\">第 " + (page + 1) + " / " + pages + " 页</span>" + action("下一页", "rank-page", "1", "small") + "</div>";
  const markup = '<section class="card">' + cardTitle("盟约排行榜", "rank") + info +
    (rows.length ? '<div class="table-wrap" style="margin-top:12px"><table><thead><tr>' +
      titles.map((label, i) => '<th class="' + (i >= 3 ? "num" : "") + '">' + label + "</th>").join("") +
      "</tr></thead><tbody>" + renderRows + "</tbody></table></div>" + pager :
      '<div class="empty" style="margin-top:12px">当前筛选下没有可排名的结果。</div>') +
    (rejected.length ? fold("查看排除原因", '<ul class="source-list">' + rejected.map(([name, text]) =>
      "<li>" + html(name) + " · " + html(text) + "</li>").join("") + "</ul>", "rank.excluded") : "") + "</section>";
  return { markup, csv: [["名次", "干员", "调配等阶", "永久层数", ...Object.values(metricNames)],
    ...rows.map(({ report, levelsNow }, index) => [index + 1, report.op.name, report.op.tier, levelsNow,
      ...Object.keys(metricNames).map(metric => readMetric(report, metric))])], charts: [], pages };
}

export function equipmentPage(db, ui) {
  const rows = ui.loadouts.map((equipment, i) => ({
    label: i === 0 ? "A · 基准" : "方案 " + String.fromCharCode(65 + i),
    report: calculate(db, { ...ui.config, equipment }, ui.env),
  }));
  const base = rows[0]?.report.cycleDps;
  const gain = result => base > 0 && Number.isFinite(result) ? (result / base - 1) * 100 : null;
  const cards = rows.map(({ label, report }, i) => '<article class="rule-card"><div class="side-row spread"><h3>' + html(label) + "</h3>" +
    (i ? action("移除方案", "remove-loadout", String(i), "quiet square small", "x") : "") + "</div>" +
    gearFields(db, "loadouts." + i, ui.loadouts[i], report.ctx?.state.slots ?? 2) +
    '<p class="sub" style="margin-top:8px">' + (report.ctx?.equipment.map(item => html(item.name)).join("／") || "无装备") + "</p></article>").join("");
  let n = 0;
  const table = rows.map(({ label, report }) => {
    const uplift = gain(report.cycleDps);
    return '<tr><td>' + html(label) + '</td><td>' + supportBadge(report) + "</td>" +
      Object.keys(metricNames).map(metric => tableCell(readMetric(report, metric))).join("") +
      '<td class="num">' + (n++ === 0 ? "基准" : uplift === null ? "—" : num(uplift) + "%") + "</td></tr>";
  }).join("");
  const chart = drawBarOptions("装备方案全周期 DPS", rows.map(row => row.label), rows.map(row => row.report.cycleDps), "DPS");
  const markup = '<section class="card">' + cardTitle("装备方案", "equipment", action("添加方案", "add-loadout", "", "small accent", "plus")) +
    '<p class="sub">首项为相对输出增幅的基准。组合配件同时选中时自动合成。</p><div class="split">' + cards +
    '</div></section><section class="card chart-card">' + cardTitle("方案全周期 DPS", "compare") +
    '<div id="equipment-plot" class="plot-root"></div><div class="table-wrap"><table><thead><tr><th>方案</th><th>可信度</th>' +
    [...Object.values(metricNames), "相对增幅"].map(label => '<th class="num">' + label + "</th>").join("") +
    "</tr></thead><tbody>" + table + "</tbody></table></div></section>";
  return { markup, charts: [["equipment-plot", chart, "equipment"]], csv: [["方案", "装备", "可信度", ...Object.values(metricNames), "相对增幅%"],
    ...rows.map(({ label, report }) => [label, report.ctx?.equipment.map(item => item.name).join("、"), SUPPORT[report.status],
      ...Object.keys(metricNames).map(metric => readMetric(report, metric)), gain(report.cycleDps)])] };
}
