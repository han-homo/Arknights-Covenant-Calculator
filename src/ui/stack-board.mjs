import { associatedBonds, equippedOperator } from "../engine/season.mjs";
import { cleanStackUnit, stackPoint } from "../engine/stack-traits.mjs";
import { action, cardTitle, checkbox, gearFields, html, num, operatorOptions, selectField } from "./forms.mjs";

export const stackFacingOptions = [["right", "右"], ["down", "下"], ["left", "左"], ["up", "上"]];
const facingArrows = { right: "→", down: "↓", left: "←", up: "↑" };
const stackCellKey = value => stackPoint(value)?.join(",") ?? "";
const isStackBoardPlaced = row => !row.bench && !!stackPoint(row.stackPos);

function stackConversionOptions(db) {
  const bases = db.equipment.filter(item => item.quality === "base" && !item.consumable);
  const converter = bases.find(item => item.copiesEquipmentBonds);
  const targets = db.bonds.flatMap(bond => {
    const gear = bases.find(item => item.grantsBond === bond.id);
    return gear ? [{ bond, gear }] : [];
  });
  return { converter, targets };
}

function stackConversionPlan(record, equipment, converter, target) {
  const id = target.bond.id;
  const owned = associatedBonds(record, equipment);
  if (owned.has(id)) return { already: record.bonds.includes(id) ? "自带" : "已转职" };
  const missing = [];
  if (!equipment.some(item => item.copiesEquipmentBonds)) missing.push(converter);
  if (!equipment.some(item => item.grantsBond === id)) missing.push(target.gear);
  if (equipment.length + missing.length <= record.slots) return { loadout: [...equipment, ...missing] };
  const swapIndex = equipment.findLastIndex(item => item.grantsBond && owned.has(item.grantsBond) &&
    !record.bonds.includes(item.grantsBond) && item.grantsBond !== id);
  if (swapIndex >= 0 && missing.length === 1)
    return { loadout: equipment.with(swapIndex, target.gear), replaces: equipment[swapIndex] };
  return { unavailable: true };
}

function stackBoardRow(ui, cell = ui.stackView.boardSelected) {
  if (!cell) return undefined;
  return ui.env.lineup.find(row => !row.bench && stackCellKey(row.stackPos) === cell);
}

export function stackBoardAction(db, ui, kind, value) {
  const { stackView: view, env } = ui;
  const selected = stackBoardRow(ui);
  if (kind === "stack-board-new") {
    view.boardSelected = "";
    return;
  }
  if (kind === "stack-board-reset") {
    env.lineup = env.lineup.filter(row => !isStackBoardPlaced(row));
    view.boardSelected = "";
    return;
  }
  if (kind === "stack-board-tile") {
    const point = stackPoint(value);
    if (!point) return;
    const cell = point.join(",");
    const target = stackBoardRow(ui, cell);
    if (selected) {
      if (selected === target) {
        view.boardSelected = "";
        return;
      }
      if (target) target.stackPos = selected.stackPos;
      selected.stackPos = cell;
      view.boardSelected = cell;
    } else if (target) {
      view.boardSelected = cell;
    } else {
      const row = env.lineup.find(item => !item.bench && !stackPoint(item.stackPos) &&
        item.operator === view.boardOperator && item.state === view.boardPhase);
      if (!row && env.lineup.length >= 26) return "阵容已满，请先删除一个阵容干员";
      if (!env.stackPlan.boardOnly) {
        env.stackPlan.boardOnly = true;
        env.bondMode = "lineup";
      }
      const placed = row ?? { operator: view.boardOperator, state: view.boardPhase,
        bench: false, equipment: [], ...cleanStackUnit() };
      placed.stackPos = cell;
      placed.stackFacing = view.boardFacing;
      if (!row) env.lineup.push(placed);
    }
    return;
  }
  if (!selected) return;
  if (kind === "stack-board-remove") {
    env.lineup.splice(env.lineup.indexOf(selected), 1);
    view.boardSelected = "";
  } else if (kind === "stack-board-reserve") {
    selected.bench = true;
    selected.stackPos = "";
    view.boardSelected = "";
  } else if (kind === "stack-board-convert") {
    const op = db.operators.find(row => row.id === selected.operator);
    const { converter, targets } = stackConversionOptions(db);
    const target = targets.find(({ bond }) => bond.id === value);
    if (!converter || !target) return;
    const equip = equippedOperator(op, selected.state, selected.equipment, db);
    const plan = stackConversionPlan(op.states[selected.state], equip, converter, target);
    if (plan.unavailable) return target.bond.name + "转职需要" + converter.name + "和" + target.gear.name + "，请先腾出装备栏";
    if (plan.loadout) selected.equipment = plan.loadout.map(item => item.id);
  }
}

function stackBoardConversions(db, selected) {
  const { converter, targets } = stackConversionOptions(db);
  if (!converter || selected.record.slots < 2 || !targets.length) return "";
  return '<div class="board-conversions"><h3>快速转职</h3><div class="board-actions" role="group" aria-label="快速转职">' +
    targets.map(target => {
      const { bond, gear } = target;
      const plan = stackConversionPlan(selected.record, selected.equipment, converter, target);
      const title = plan.already ?? (converter.name + " ＋ " + gear.name +
        (plan.replaces ? "，替换" + plan.replaces.name : plan.unavailable ? "，需要空余装备栏" : ""));
      return '<button type="button" class="button small ' + (plan.already === "已转职" ? "accent" : "quiet") +
        '" data-action="stack-board-convert" data-value="' + html(bond.id) + '" title="' + html(title) +
        '" aria-label="' + html(bond.name + "转职" + (plan.already ? "，" + plan.already : "")) + '"' +
        (plan.already ? " disabled" : "") + ">" + html(bond.name) +
        (plan.already ? '<span class="board-convert-status">' + plan.already + "</span>" : "") + "</button>";
    }).join("") +
    '</div><p class="sub">自动配齐变形同构体和对应配件。空栏可追加转职，满栏时可切换最后一件转职配件。</p></div>';
}

function stackBoardLayers(gains) {
  const signed = value => value > 0 ? "+" + num(value) : num(value);
  const cards = gains.map(({ bond, current, maximum, settled, uncertain }) =>
    '<div class="board-layer" data-board-bond="' + html(bond.id) + '"><div class="board-layer-top"><b>' + html(bond.name) +
    '</b><span>上限 <strong data-board-gain="maximum">' + signed(maximum) + '</strong></span></div>' +
    (uncertain ? '<span class="board-layer-pending">上限待定</span>' : "") +
    '<small>按输入 <span data-board-gain="current">' + signed(current) + '</span> · 结算 <span data-board-gain="settled">' +
    num(settled) + '</span></small></div>').join("");
  return '<div class="board-layers"><h3>本轮各盟约新增层数</h3>' +
    (gains.length ? '<div class="board-layer-grid">' + cards + "</div>" : '<p class="sub">本轮暂无盟约新增层数。</p>') + "</div>";
}

export function stackBoard(db, ui, units, maximumText, gains) {
  const { env, stackView: view } = ui;
  const placed = new Map(units.filter(unit => unit.point && unit.index != null).map(unit => [unit.point.join(","), unit]));
  const selected = placed.get(view.boardSelected);
  const front = selected ? selected.point.map((coord, axis) => coord + selected.facing[axis]).join(",") : "";
  const tiles = Array.from({ length: 35 }, (_, i) => {
    const cell = [i % 7 - 3, Math.floor(i / 7) - 2].join(",");
    const unit = placed.get(cell);
    const facing = unit ? unit.input.stackFacing : "";
    const picked = unit && cell === view.boardSelected;
    const label = unit ? cell + "，" + unit.name + "，朝" + stackFacingOptions.find(([id]) => id === facing)?.[1] : cell + "，空格";
    return '<button type="button" class="board-tile' + (unit ? " occupied" : "") +
      (cell === front ? " facing" : "") + '" data-action="stack-board-tile" data-value="' + cell +
      '" aria-label="' + html(label) + '" aria-pressed="' + Boolean(picked) + '" title="' + html(label) + '">' +
      (unit ? '<span class="board-tile-meta"><span>#' + (unit.index + 1) + '</span><b aria-hidden="true">' +
        facingArrows[facing] + '</b></span><strong>' + html(unit.name) + '</strong><span class="board-tile-state">' +
        (unit.state === "elite" ? "精锐" : "初始") + '</span>' : '<span class="board-tile-state">' + cell + "</span>") + "</button>";
  }).join("");
  const eligible = units.filter(unit => unit.index != null && !unit.bench && !unit.point);
  const reserve = units.filter(unit => unit.bench);
  const header = cardTitle("叠层棋盘", "target", '<span class="board-maximum">本轮最多新增 <strong data-stack-total="maximum">' +
    html(maximumText) + "</strong></span>");
  const palette = '<div class="fields auto">' +
    selectField("待放置干员", "stackView.boardOperator", view.boardOperator, operatorOptions(db, view.boardOperator)) +
    selectField("放置状态", "stackView.boardPhase", view.boardPhase, [["initial", "初始"], ["elite", "精锐"]]) +
    selectField("放置朝向", "stackView.boardFacing", view.boardFacing, stackFacingOptions) + "</div>";
  let editor = "";
  if (selected) {
    const path = "env.lineup." + selected.index;
    const bondNames = [...associatedBonds(selected.record, selected.equipment)].map(id => db.bonds.find(bond => bond.id === id)?.name ?? id);
    editor = '<div class="board-editor"><div class="side-row spread"><strong>#' + (selected.index + 1) + " " + html(selected.name) +
      '</strong><span class="small-muted">' + html(bondNames.join(" · ")) + "</span></div>" +
      '<div class="fields two">' + selectField("所选干员朝向", path + ".stackFacing", selected.input.stackFacing, stackFacingOptions) +
      selectField("所选干员状态", path + ".state", selected.state, [["initial", "初始"], ["elite", "精锐"]]) + "</div>" +
      '<div class="board-actions">' +
      action("移到整备区", "stack-board-reserve", "", "small quiet") +
      action("移除干员", "stack-board-remove", "", "small quiet board-danger", "x") + "</div>" +
      stackBoardConversions(db, selected) +
      gearFields(db, path + ".equipment", selected.input.equipment ?? [], selected.record.slots) + "</div>";
  }
  return '<section class="card stack-board">' + header + palette +
    '<div class="board-instructions"><p class="sub">' +
    (selected ? "点击空格移动，点击另一名干员交换，双方保留朝向。亮框标出所选干员的正前方。" :
      "点击空格放置，可重复放置同名干员。点击已放置的干员可修改朝向和装备。") +
    '</p><div class="board-actions">' +
    (selected ? action("返回放置", "stack-board-new", "", "small quiet", "plus") : "") +
    (env.lineup.some(isStackBoardPlaced) ? action("重置棋盘", "stack-board-reset", "", "small quiet board-danger") : "") +
    '</div></div>' +
    '<div class="board-grid" role="group" aria-label="叠层站位格">' + tiles + "</div>" +
    '<div class="board-footer">' + checkbox("仅按棋盘和整备区结算阵容", "env.stackPlan.boardOnly", env.stackPlan.boardOnly) +
    '<span class="small-muted">' + placed.size + " 在场 · " + reserve.length + " 整备 · " + eligible.length + " 未放置</span></div>" +
    stackBoardLayers(gains) + editor + "</section>";
}
