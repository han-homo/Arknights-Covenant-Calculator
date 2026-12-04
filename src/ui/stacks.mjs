import { integerInput } from "../engine/rules.mjs";
import { associatedBonds, equippedOperator, resolveBonds } from "../engine/season.mjs";
import { stackCatalogue, stackEvents, usableStackEvents } from "../engine/stack-traits.mjs";
import { action, bondEditor, cardTitle, checkbox, fold, html, inputField, num, operatorOptions, selectField, sourceLink } from "./forms.mjs";
import { categories, tierText } from "./state.mjs";

function stackLead(db, config) {
  const op = db.operators.find(row => row.id === config.operator);
  const equipment = equippedOperator(op, config.state, config.equipment, db);
  return { op, stateKey: config.state, equipment, bondIds: associatedBonds(op.states[config.state], equipment) };
}

export function stackSidebar(db, ui) {
  const lead = stackLead(db, ui.config);
  return '<section class="card">' + cardTitle("计算对象", "single") +
    '<div class="fields">' + selectField("选择干员", "config.operator", ui.config.operator, operatorOptions(db, ui.config.operator)) +
    selectField("养成状态", "config.state", ui.config.state, [["initial", "初始"], ["elite", "精锐"]]) + "</div></section>" +
    '<section class="card">' + cardTitle("基准盟约与阵容", "equipment") +
    bondEditor(db, ui.env, "env", lead, { showLineup: true }) + "</section>";
}

function stackTable(headers, rows, empty) {
  if (!rows.length) return '<p class="sub">' + html(empty) + "</p>";
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(key => "<th>" + html(key) + "</th>").join("") +
    "</tr></thead><tbody>" + rows.map(row => "<tr>" + row.map(cell => "<td>" + cell + "</td>").join("") +
    "</tr>").join("") + "</tbody></table></div>";
}

function stackControls(plan) {
  const path = "env.stackPlan.";
  const numeric = [["shopLevel", "调度中心等级", 1, 6], ["refreshes", "本轮已刷新次数", 0, 1000],
    ["obtained", "本轮累计获得干员", 0, 1000], ["spent", "本轮已消耗资金", 0, 1000],
    ["survivors", "战后存活人数", 0, 26]];
  const flow = '<div class="fields auto">' + numeric.map(([key, label, min, max]) => inputField(label, path + key, plan[key],
    { step: 1, min, max })).join("") + "</div>";
  return '<section class="card">' + cardTitle("叠层场景", "settings") +
    '<div class="fields">' + checkbox("将结算层数应用到伤害计算", path + "apply", plan.apply) +
    '<p class="sub">在当前输入层数上推演一轮。应用后，伤害时间轴从此快照开始，已投影的叠层事件只结算一次。</p>' +
    checkbox("计入本轮整备开始、刷新和整备结束特质", path + "prep", plan.prep) +
    checkbox("结算战后转化并清除剩余临时层", path + "nextPrep", plan.nextPrep) + flow +
    fold("战斗上限的估算规则", '<div class="fields two">' +
      selectField("叠层上限取整", path + "rounding", plan.rounding, [["floor", "向下取整"], ["round", "四舍五入"], ["ceil", "向上取整"]]) +
      '<div>' + checkbox("先加固定上限，再应用百分比", path + "flatFirst", plan.flatFirst) +
      checkbox("基础已满后，阿米娅仍按触发次数追加", path + "bonusAfterCap", plan.bonusAfterCap) +
      '</div></div><p class="sub">不同来源的百分比相加。同类增幅取最高。默认只有实际加到基础层时才计算阿米娅额外层，两个规则可按实测切换。</p>',
    "stack.uncertainRules") + "</div></section>";
}

function stackMemberControls(stacks) {
  const editors = stacks.units.map(unit => {
    const path = unit.index == null ? "env.stackPlan.lead" : "env.lineup." + unit.index;
    const init = unit.input ?? {};
    const position = unit.bench ? "" : '<div class="fields two">' +
      inputField("所在格 X,Y", path + ".stackPos", init.stackPos ?? "", { type: "text", placeholder: "例如 1,2", maxlength: 24 }) +
      selectField("朝向", path + ".stackFacing", init.stackFacing ?? "right",
        [["right", "右"], ["left", "左"], ["up", "上"], ["down", "下"]]) + "</div>";
    const events = usableStackEvents(unit, stacks.units).map(event => inputField(stackEvents[event], path + ".stackEvents." + event,
      unit.events[event] ?? 0, { step: 1, max: 1000 })).join("");
    return fold((unit.index == null ? "" : (unit.index + 1) + " · ") + unit.name + " · " +
      (unit.state === "elite" ? "精锐" : "初始") + (unit.bench ? " · 整备" : "") + (unit.isLead ? " · 计算对象" : ""),
      position + (events ? '<div class="fields auto">' + events + "</div>" : ""), "stack.member." + unit.key, !!events);
  }).join("");
  return '<section class="card">' + cardTitle("逐名站位与触发次数", "target") +
    '<p class="sub">X 向右增加，Y 向下增加。默认每名战场干员部署一次，其余事件按填写次数。范围内击倒、控制和部署应录入此干员实际覆盖的次数。</p>' +
    editors + "</section>";
}

const stackKinds = { battle: "战斗叠层", server: "阶段结算", cap: "提高上限", extra: "额外层数", grant: "授予特质", ursus: "提高击倒临时层" };
const stackSigned = value => value > 0 ? "+" + num(value) : num(value);
const stackCapText = row => row.baseCap == null ? "—" : num(row.baseCap) +
  (row.cap == null || row.cap === row.baseCap ? "" : " → " + num(row.cap));

export function stackPage(db, ui) {
  const { env, stackView: view } = ui;
  const result = resolveBonds(db, env, stackLead(db, ui.config), { stackPreview: true });
  const { stacks } = result;
  const selected = row => !view.bond || row.bond === view.bond || row.bond === "";
  const name = id => result.view[id]?.name ?? (id ? id : "适用范围");
  const summary = Object.values(result.view).filter(b => b.stackable && (!view.bond || b.id === view.bond))
    .filter(b => view.bond || b.active || b.count || stacks.rows.some(row => row.bond === b.id) || env.bonds[b.id]);
  const rows = stacks.rows.filter(selected);
  const summaryCells = summary.map(b => {
    const original = env.bonds[b.id] ?? {};
    const permanent = integerInput(original.permanent, 0);
    const temporary = integerInput(original.temporary, 0);
    const end = stacks.totals[b.id];
    return [html(b.name), num(b.activation), b.active ? "已激活" : "未激活", num(permanent), num(temporary),
      stackSigned(end.permanent - permanent), stackSigned(end.temporary - temporary), num(end.permanent + end.temporary)];
  });
  const trace = rows.map(row => [html(row.unit), html(row.receiver), html(row.stage), html(name(row.bond)),
    num(row.uses), num(row.per), html(stackCapText(row)), stackSigned(row.permanent), stackSigned(row.temporary),
    '<span title="' + html(row.text) + '">' + html(row.note || row.trait) + "</span> " + sourceLink(row.source)]);
  const query = view.query.trim().toLowerCase();
  const catalogue = stackCatalogue(db, view.phase).filter(({ op, rules }) => {
    const parent = op.replacementFor ? db.operators.find(row => row.id === op.replacementFor)?.name : "";
    const alias = op.charId === "char_4179_monstr" ? " m3 凯尔希" : "";
    return (!query || (op.name + " " + (parent ?? "") + alias + " " + rules.map(r => r.trait.text).join(" ")).toLowerCase().includes(query));
  }).flatMap(({ op, rules }) => rules.filter(rule => !view.bond || rule.bonds.length === 0 || rule.bonds.includes(view.bond)).map(rule => [
    html(op.name) + (op.category === "backup" ? " · " + html(db.operators.find(row => row.id === op.replacementFor)?.name ?? "原型补位") : ""),
    html(tierText[op.tier]), html(categories[op.category]), html(stackKinds[rule.kind]),
    html(rule.trait.text), num(rule.cap), action("加入阵容", "stack-add", op.id, "small quiet", "plus"),
  ]));
  const filter = '<div class="fields auto">' +
    selectField("查看盟约", "stackView.bond", view.bond, [["", "全部盟约"], ...db.bonds.map(b => [b.id, b.name])]) +
    selectField("特质索引状态", "stackView.phase", view.phase, [["initial", "初始"], ["elite", "精锐"]]) +
    inputField("搜索干员或特质", "stackView.query", view.query, { type: "text", maxlength: 60, placeholder: "例如 Mon3tr 或上限" }) + "</div>";
  const warnings = [...result.warnings, ...stacks.warnings];
  const markup = stackControls(env.stackPlan) + stackMemberControls(stacks) +
    '<section class="card">' + cardTitle("结算后的盟约层数", "equipment") + filter +
    (warnings.length ? '<p class="notice">' + html(warnings.join(" · ")) + "</p>" : "") +
    stackTable(["盟约", "判定人数", "激活", "基准固定", "基准临时", "本轮固定变化", "本轮临时变化", "结算总层数"],
      summaryCells, "在左侧添加基准盟约或阵容后显示结算。") + "</section>" +
    '<section class="card">' + cardTitle("逐项来源", "details") +
    stackTable(["来源干员", "受益干员", "阶段", "盟约", "触发数", "每次", "基础 → 实际上限", "固定变化", "临时变化", "说明"],
      trace, "添加拥有叠层特质的干员后显示详细计算。") + "</section>" +
    '<section class="card">' + cardTitle("本赛季干员叠层特质索引", "data") +
    '<p class="sub">原型补位按对应槽位单列。选择初始或精锐可查看对应特质。</p>' +
    stackTable(["干员", "阶", "身份", "类型", "特质", "基础上限", "操作"], catalogue, "没有匹配特质。") + "</section>";
  return { markup, charts: [], csv: [["来源", "受益干员", "阶段", "盟约", "触发数", "每次", "基础上限", "实际计算上限", "固定变化", "临时变化", "备注", "资料"],
    ...rows.map(row => [row.unit, row.receiver, row.stage, name(row.bond), row.uses, row.per, row.baseCap, row.cap,
      row.permanent, row.temporary, row.note, row.source])] };
}
