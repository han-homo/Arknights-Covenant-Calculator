import { associatedBonds, equippedOperator } from "../engine/season.mjs";
import { cleanStackUnit, stackPoint } from "../engine/stack-traits.mjs";
import { action, cardTitle, checkbox, gearFields, html, operatorOptions, selectField } from "./forms.mjs";

export const stackFacingOptions = [["right", "右"], ["down", "下"], ["left", "左"], ["up", "上"]];
const facingArrows = { right: "→", down: "↓", left: "←", up: "↑" };
const stackGear = { converter: "chess_item_6_03_e_a", agile: "chess_item_2_10_e_a" };
const stackCellKey = value => stackPoint(value)?.join(",") ?? "";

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
  if (kind === "stack-board-reserve") {
    selected.bench = true;
    selected.stackPos = "";
    view.boardSelected = "";
  } else if (kind === "stack-board-agile") {
    const op = db.operators.find(row => row.id === selected.operator);
    const equip = equippedOperator(op, selected.state, selected.equipment, db);
    const needs = [
      ...(!equip.some(item => item.copiesEquipmentBonds) ? [stackGear.converter] : []),
      ...(!equip.some(item => item.grantsBond === "skillfulShip") ? [stackGear.agile] : []),
    ];
    if (equip.length + needs.length > op.states[selected.state].slots)
      return "灵巧转职需要变形同构体和灵巧涡轮手套，请先腾出装备栏";
    selected.equipment = [...equip.map(item => item.id), ...needs];
  }
}

export function stackBoard(db, ui, units, maximumText) {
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
      gearFields(db, path + ".equipment", selected.input.equipment ?? [], selected.record.slots) +
      '<div class="board-actions">' +
      (selected.record.slots >= 2 && !selected.record.bonds.includes("skillfulShip") ?
        action("装备灵巧转职组合", "stack-board-agile", "", "small accent", "equipment") : "") +
      action("移到整备区", "stack-board-reserve", "", "small quiet") + "</div></div>";
  }
  return '<section class="card stack-board">' + header + palette +
    '<div class="board-instructions"><p class="sub">' +
    (selected ? "点击空格移动，点击另一名干员交换，双方保留朝向。亮框标出所选干员的正前方。" :
      "点击空格放置，可重复放置同名干员。点击已放置的干员可修改朝向和装备。") +
    '</p>' + (selected ? action("返回放置", "stack-board-new", "", "small quiet", "plus") : "") + '</div>' +
    '<div class="board-grid" role="group" aria-label="叠层站位格">' + tiles + "</div>" +
    '<div class="board-footer">' + checkbox("仅按棋盘和整备区结算阵容", "env.stackPlan.boardOnly", env.stackPlan.boardOnly) +
    '<span class="small-muted">' + placed.size + " 在场 · " + reserve.length + " 整备 · " + eligible.length + " 未放置</span></div>" +
    editor + "</section>";
}
