import { normalizeEnemy } from "../engine/rules.mjs";
import { associatedBonds, equippedOperator, resolveBonds } from "../engine/season.mjs";
import { readStoredUI, persistUI, cleanUI, createConfig, localLibrary, persistLibrary, clearLibrary, applyLocalData, downloadFile, encodeCsv, decodeCsv, rescaleFrames } from "./state.mjs";
import { drawChart } from "./charts.mjs";
import { action, cardTitle, checkbox, environmentCards, fold, html, icon, operatorForm, segment } from "./forms.mjs";
import { singlePage, comparisonPage, rankingPage, equipmentPage, rankControls } from "./results.mjs";
import { detailPage, dataPage } from "./inspect.mjs";
import { stackPage, stackSidebar } from "./stacks.mjs";
import { stackBoardAction } from "./stack-board.mjs";
import { cleanStackUnit } from "../engine/stack-traits.mjs";

const seasonData = JSON.parse(document.getElementById("season-data").textContent);
const baseDb = { ...seasonData, operators: [...seasonData.operators, ...(seasonData.customCandidates ?? [])] };
let db = baseDb;
let startupMessage = "";
try {
  const local = localLibrary();
  if (local) db = applyLocalData(baseDb, local);
} catch (error) {
  startupMessage = "本地资料载入失败 · " + error.message;
}
let ui = readStoredUI(db);
let activeView = { csv: [], pages: 1 };
let importedResults = null;
let plotDisposers = [];
let toastHandle;
let refreshHandle;
const foldState = new Map();
const legends = new Map();
const navigation = document.getElementById("navigation");
const heading = document.getElementById("heading");
const workspace = document.getElementById("workspace");
const toastNode = document.getElementById("toast");

const headings = {
  single: ["单干员计算", "配置干员、盟约和敌人，计算普攻、技能及全周期输出。"],
  compare: ["多干员对比", "使用共享战场条件，或单独设置每名干员的环境。"],
  rank: ["盟约排行榜", "按人数和层数比较赛季预设，筛选已验证的静态输出。"],
  equipment: ["装备对比", "为同一干员比较装备栏配置和相对输出增幅。"],
  stacks: ["盟约叠层", "按阵容、站位和触发次数计算每名干员提供的层数。"],
  details: ["计算明细", "查看属性修饰、盟约激活、逐段伤害和来源。"],
  data: ["数据状态", "浏览规程序列Ⅰ的资料、覆盖率与计算限制。"],
};

function toast(message, error = false) {
  clearTimeout(toastHandle);
  toastNode.textContent = message;
  toastNode.className = error ? "show error" : "show";
  toastHandle = setTimeout(() => { toastNode.className = ""; }, 3800);
}

function rememberFolds(root) {
  for (const entry of root.querySelectorAll("details[data-fold]")) foldState.set(entry.dataset.fold, entry.open);
}

function restoreFolds(root) {
  for (const entry of root.querySelectorAll("details[data-fold]")) {
    if (foldState.has(entry.dataset.fold)) entry.open = foldState.get(entry.dataset.fold);
  }
}

function activeField(root) {
  const field = document.activeElement;
  if (!field?.dataset.path || !root.contains(field)) return null;
  return { path: field.dataset.path, start: field.selectionStart, end: field.selectionEnd };
}

function restoreField(root, current) {
  if (!current) return;
  const field = [...root.querySelectorAll("[data-path]")].find(element => element.dataset.path === current.path);
  if (!field) return;
  field.focus({ preventScroll: true });
  if (current.start !== null && typeof field.setSelectionRange === "function") field.setSelectionRange(current.start, current.end);
}

function unitCard(config, path, withGear = true) {
  return '<section class="card">' + cardTitle("干员配置", "single") + operatorForm(db, config, path, withGear) + "</section>";
}

function compareSide() {
  const header = '<section class="card">' + cardTitle("对比干员", "compare", action("添加干员", "add-compare", "", "accent small", "plus")) +
    '<p class="sub">最多同时比较 8 名干员。</p></section>';
  const editors = ui.compare.rows.map((row, index) => {
    const path = "compare.rows." + index;
    const own = checkbox("使用独立环境", path + ".own", row.own);
    const envSelect = segment([["static", "静态理论"], ["timeline", "时间轴"]], path + ".env.analysisMode", row.env.analysisMode, true);
    const env = row.own ? fold("独立环境参数", envSelect + environmentCards(db, row.env, path + ".env", row.config),
      path + ".ownEnvironment", true) : "";
    const op = db.operators.find(entry => entry.id === row.config.operator);
    return '<section class="card">' + cardTitle(op?.name ?? "干员", "target",
      ui.compare.rows.length > 1 ? action("移除对比干员", "remove-compare", index, "quiet small square", "x") : "") +
      fold("干员配置", operatorForm(db, row.config, path + ".config"), path + ".operatorSettings", index === 0) +
      own + env + "</section>";
  }).join("");
  return header + editors + '<section class="card"><h2>共享环境</h2></section>' + environmentCards(db, ui.env, "env");
}

function sidebarMarkup() {
  if (ui.tab === "compare") return compareSide();
  if (ui.tab === "stacks") return stackSidebar(db, ui);
  if (ui.tab === "rank") return '<section class="card">' + cardTitle("排序与筛选", "rank") + rankControls(db, ui) +
    "</section>" + environmentCards(db, ui.env, "env");
  return unitCard(ui.config, "config", ui.tab !== "equipment") + environmentCards(db, ui.env, "env", ui.config);
}

function drawResults() {
  const output = document.getElementById("output");
  if (!output) return;
  const current = activeField(output);
  rememberFolds(output);
  for (const dispose of plotDisposers) dispose();
  plotDisposers = [];
  const renderers = { single: singlePage, compare: comparisonPage, rank: rankingPage, equipment: equipmentPage,
    details: detailPage, data: dataPage, stacks: stackPage };
  try {
    activeView = renderers[ui.tab](db, ui, importedResults);
    output.innerHTML = activeView.markup;
    for (const [id, spec, key] of activeView.charts) {
      if (!legends.has(key)) legends.set(key, new Set());
      plotDisposers.push(drawChart(document.getElementById(id), spec, legends.get(key)));
    }
    restoreFolds(output);
    restoreField(output, current);
  } catch (error) {
    console.error(error);
    activeView = { csv: [], pages: 1 };
    output.innerHTML = '<section class="card empty">计算发生错误。请检查配置参数。<p>' + html(error.message) + "</p></section>";
  }
}

function drawLayout() {
  clearTimeout(refreshHandle);
  rememberFolds(workspace);
  const retained = activeField(workspace);
  navigation.innerHTML = Object.entries(headings).map(([key, [label]]) => '<button type="button" data-action="tab" data-value="' + key +
    '"' + (ui.tab === key ? ' aria-current="page"' : "") + ">" + icon(key) + html(label) + "</button>").join("");
  const [title, copy] = headings[ui.tab];
  const mode = ["rank", "data", "stacks"].includes(ui.tab) ? "" :
    segment([["static", "静态理论"], ["timeline", "时间轴估算"]], "env.analysisMode", ui.env.analysisMode);
  const mobileJump = ["single", "stacks"].includes(ui.tab) ? action("配置参数", "jump-settings", "", "small mobile-jump", "settings") : "";
  heading.innerHTML = "<div><h1>" + html(title) + "</h1><p>" + html(copy) + "</p></div>" + '<div class="inline-controls">' + mode + mobileJump + "</div>";
  workspace.innerHTML = ui.tab === "data" ? '<div class="stack" id="output"></div>' :
    '<div class="layout' + (ui.tab === "stacks" ? " stacks-layout" : "") + '"><aside class="side" aria-label="配置">' + sidebarMarkup() +
    '</aside><div class="stack" id="output"></div></div>';
  restoreFolds(workspace);
  drawResults();
  restoreField(workspace, retained);
}

function getValue(path) { return path.split(".").reduce((object, key) => object[key], ui); }

function assign(path, value) {
  const names = path.split(".");
  const end = names.pop();
  const owner = names.reduce((object, key) => object[key], ui);
  owner[end] = value;
}

function enemyPreset(env, resetFlags = false) {
  const selected = db.enemies.find(record => record.id === env.enemyId);
  if (!selected) {
    if (resetFlags) env.enemy = normalizeEnemy({ ...env.enemy, boss: false, elite: false, ordinaryHp: null, weight: null, levitateImmune: false, frozenImmune: false, stunImmune: false, sleepImmune: false, fearImmune: false });
    return;
  }
  env.enemy = normalizeEnemy({ ...env.enemy, ...selected.panel, boss: selected.boss || selected.grade === "BOSS",
    elite: selected.elite, ordinaryHp: resetFlags ? null : env.enemy.ordinaryHp,
    hp: selected.hpByMode?.[env.difficulty] ?? selected.panel.hp,
    status: "normal", airborne: selected.airborne ?? false, weight: selected.panel.weight ?? null,
    levitateImmune: selected.panel.levitateImmune ?? false,
    sleepImmune: selected.panel.sleepImmune ?? false, fearImmune: selected.panel.fearImmune ?? false,
  });
}

function handleChangedPath(path, value) {
  if (path.endsWith(".addBond")) {
    if (!value) return;
    const env = getValue(path.slice(0, -8));
    env.bonds[value] = { count: 0, permanent: 0, temporary: 0 };
    if (!ui.graphBond || ui.tab === "single") ui.graphBond = value;
    drawLayout();
    persistUI(ui);
    return;
  }
  const key = path.split(".").at(-1);
  const parent = path.includes(".") ? path.slice(0, path.lastIndexOf(".")) : "";
  if (key === "bench") value = value === "yes";
  if (key === "agileNear" || key === "cultivate" || key === "fps") value = Number(value);
  if (key === "fps") {
    const a = getValue(parent);
    const configs = parent === "env.assumptions" ? [ui.config, ...ui.compare.rows.filter(row => !row.own).map(row => row.config)] :
      [getValue(parent.split(".").slice(0, -2).join(".")).config];
    for (const config of configs) for (const field of ["normalFrames", "skillFrames"])
      config[field] = rescaleFrames(config[field], a.fps, value);
    a.silverHitFrames = rescaleFrames(a.silverHitFrames, a.fps, value);
  }
  assign(path, value);
  if (["stackView.boardOperator", "stackView.boardPhase", "stackView.boardFacing"].includes(path))
    ui.stackView.boardSelected = "";
  if (path === "env.stackPlan.boardOnly" && value) ui.env.bondMode = "lineup";
  const isOperatorConfig = parent === "config" || parent.endsWith(".config");
  if (key === "skill" && isOperatorConfig) getValue(parent).skillFrames = 0;
  if (["operator", "state"].includes(key) && isOperatorConfig) {
    const config = getValue(parent);
    config.skill = "default";
    config.module = "default";
    config.moduleRank = "";
    config.normalFrames = 0;
    config.skillFrames = 0;
    if (key === "operator") config.potential = 0;
    const op = db.operators.find(row => row.id === config.operator);
    config.equipment = config.equipment.slice(0, op.states[config.state].slots);
    if (path === "config.operator") {
      const bonds = op.states[config.state].bonds;
      ui.graphBond = bonds.find(id => db.bonds.some(row => row.id === id && row.stackable)) ?? ui.graphBond;
    }
  }
  if (key === "enemyId" || key === "difficulty") enemyPreset(getValue(parent), key === "enemyId");
  if (path.startsWith("rank.") && path !== "rank.page") ui.rank.page = 0;
  if (path === "dataView.group" || path === "dataView.query") {
    ui.dataView.page = 0;
    ui.dataView.picked = "";
  }
  persistUI(ui);
  drawLayout();
}

function refreshBondIndicators() {
  const root = document.querySelector(".side");
  if (!root) return;
  const op = db.operators.find(item => item.id === ui.config.operator);
  const state = op.states[ui.config.state];
  const equipment = equippedOperator(op, ui.config.state, ui.config.equipment, db);
  const lead = ["single", "details", "equipment", "stacks"].includes(ui.tab) ? { op, stateKey: ui.config.state,
    equipment, bondIds: associatedBonds(state, equipment) } : null;
  const view = resolveBonds(db, ui.env, lead, { boardPreview: ui.tab === "stacks" }).view;
  for (const node of root.querySelectorAll("[data-bond]")) {
    if (!node.querySelector('[data-path^="env.bonds"]')) continue;
    const row = view[node.dataset.bond];
    node.querySelector(".small-muted").textContent = row.banned ? "难度禁用" : row.active ? "已激活" : "未激活";
  }
}

function scheduleResults() {
  clearTimeout(refreshHandle);
  refreshHandle = setTimeout(() => { refreshBondIndicators(); drawResults(); }, 85);
}

function loadConfigFile(payload) {
  const compatible = payload?.season && [db.meta.id, db.meta.previousConfigId].includes(payload.season);
  if (payload?.kind !== "regulation-dps-config" || payload.schema !== 1 || !compatible || !payload.state) {
    throw new Error("请选择规程序列Ⅰ导出的配置 JSON");
  }
  ui = cleanUI(payload.state, db);
  persistUI(ui);
  drawLayout();
  toast(payload.season === db.meta.id ? "配置已导入" : "旧配置已迁移至当前规则");
}

function loadDataFile(payload) {
  db = applyLocalData(baseDb, payload);
  const permanent = persistLibrary(payload);
  ui = cleanUI(ui, db);
  ui.tab = "data";
  drawLayout();
  toast(permanent ? "本地资料已导入" : "已在本窗口导入，本地存储不可用");
}

function changeArray(target, operation, index) {
  const values = getValue(target);
  operation(values, index);
  persistUI(ui);
  drawLayout();
}

function doAction(name, value) {
  const [path, item] = value.split("|");
  switch (name) {
    case "tab":
      if (!Object.hasOwn(headings, value)) break;
      ui.tab = value;
      persistUI(ui);
      drawLayout();
      window.scrollTo({ top: 0, behavior: "instant" });
      break;
    case "jump-settings":
      document.querySelector(".side")?.scrollIntoView({ block: "start" });
      break;
    case "save":
      toast(persistUI(ui) ? "配置已保存到本设备" : "本地存储不可用，可导出配置 JSON");
      break;
    case "import-config": document.getElementById("config-file").click(); break;
    case "import-data": document.getElementById("data-file").click(); break;
    case "import-csv": document.getElementById("csv-file").click(); break;
    case "clear-csv": importedResults = null; drawResults(); break;
    case "export-imported-csv":
      if (importedResults) downloadFile("规程-历史结果.csv", encodeCsv(importedResults), "text/csv;charset=utf-8");
      break;
    case "export-config":
      downloadFile("规程-配置.json", JSON.stringify({ kind: "regulation-dps-config", schema: 1, season: db.meta.id, state: ui }, null, 2), "application/json");
      toast("配置 JSON 已导出");
      break;
    case "export-csv":
      if (!activeView.csv.length) { toast("当前页面没有可导出的结果"); break; }
      downloadFile("规程-" + headings[ui.tab][0] + ".csv", encodeCsv(activeView.csv), "text/csv;charset=utf-8");
      toast("当前结果 CSV 已导出");
      break;
    case "export-data-example": {
      const unit = baseDb.operators.find(op => op.id === "char_367_swllow");
      const enemy = baseDb.enemies.find(row => row.boss);
      downloadFile("规程-本地资料样例.json", JSON.stringify({ schema: 1, season: db.meta.id,
        operators: [{ ...unit, id: "local_sample_swllow", name: unit.name + "（样例）" }],
        enemies: [{ ...enemy, id: "local_sample_enemy", name: enemy.name + "（样例）" }] }, null, 2), "application/json");
      break;
    }
    case "reset-data":
      db = baseDb;
      clearLibrary();
      ui = cleanUI(ui, db);
      persistUI(ui);
      drawLayout();
      toast("已恢复内置资料");
      break;
    case "remove-bond":
      delete getValue(path).bonds[item];
      persistUI(ui);
      drawLayout();
      break;
    case "add-lineup":
      changeArray(path + ".lineup", list => {
        if (list.length < 26) list.push({ operator: ui.config.operator, state: ui.config.state, bench: false, equipment: [], ...cleanStackUnit() });
      });
      break;
    case "stack-add":
      changeArray("env.lineup", list => {
        if (list.length < 26 && db.operators.some(op => op.id === value))
          list.push({ operator: value, state: ui.stackView.phase, bench: false, equipment: [], ...cleanStackUnit() });
      });
      break;
    case "stack-board-tile":
    case "stack-board-new":
    case "stack-board-reserve":
    case "stack-board-remove":
    case "stack-board-reset":
    case "stack-board-convert": {
      if (name === "stack-board-reset" && !window.confirm("清空所有已放置干员（包括棋盘外坐标）？整备区、未放置干员和基准层数会保留。")) break;
      const previousCell = ui.stackView.boardSelected;
      const message = stackBoardAction(db, ui, name, value);
      if (message) { toast(message); break; }
      persistUI(ui);
      drawLayout();
      const focusCell = name === "stack-board-tile" ? value :
        (name === "stack-board-remove" || name === "stack-board-reserve") ? previousCell : "";
      if (focusCell)
        Array.from(document.querySelectorAll('[data-action="stack-board-tile"]'))
          .find(tile => tile.dataset.value === focusCell)?.focus({ preventScroll: true });
      if (name === "stack-board-reset") document.querySelector('[data-path="stackView.boardOperator"]')?.focus({ preventScroll: true });
      break;
    }
    case "remove-lineup": changeArray(path + ".lineup", list => list.splice(Number(item), 1)); break;
    case "add-external":
      changeArray(path + ".external", list => {
        if (list.length < 12) list.push({ name: "独立来源", kind: "summon", type: "arts", fixed: 0, every: 1, start: 0 });
      });
      break;
    case "remove-external": changeArray(path + ".external", list => list.splice(Number(item), 1)); break;
    case "add-compare":
      if (ui.compare.rows.length >= 8) { toast("已达到 8 名对比干员"); break; }
      changeArray("compare.rows", list => list.push({ config: createConfig(ui.config.operator, ui.config.state),
        own: false, env: structuredClone(ui.env) }));
      break;
    case "remove-compare": changeArray("compare.rows", list => list.splice(Number(value), 1)); break;
    case "add-loadout":
      if (ui.loadouts.length >= 4) { toast("已达到 4 套方案"); break; }
      changeArray("loadouts", list => list.push([]));
      break;
    case "remove-loadout": changeArray("loadouts", list => list.splice(Number(value), 1)); break;
    case "rank-page":
      ui.rank.page = Math.max(0, Math.min(activeView.pages - 1, ui.rank.page + +value));
      drawResults();
      break;
    case "data-page":
      ui.dataView.page = Math.max(0, Math.min(activeView.pages - 1, ui.dataView.page + +value));
      drawResults();
      break;
    case "data-pick": ui.dataView.picked = value; drawResults(); break;
    default: break;
  }
}

document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.set) {
    handleChangedPath(button.dataset.set, button.dataset.value);
  } else if (button.dataset.action) {
    doAction(button.dataset.action, button.dataset.value ?? "");
    const menu = button.closest(".dropdown");
    if (menu) menu.open = false;
  }
});

document.addEventListener("input", event => {
  const element = event.target;
  const path = element.dataset.path;
  if (!path || element.tagName !== "INPUT" || element.type === "checkbox") return;
  if (element.type === "number" && (element.validity.badInput || element.value === "" && !path.includes(".stackLimits."))) return;
  assign(path, element.type === "number" && element.value !== "" ? element.valueAsNumber : element.value);
  if (path === "rank.levels" || path === "rank.count") ui.rank.page = 0;
  if (path === "dataView.query") { ui.dataView.page = 0; ui.dataView.picked = ""; }
  persistUI(ui);
  scheduleResults();
});

document.addEventListener("change", event => {
  const element = event.target;
  const path = element.dataset.path;
  if (path && (element.tagName === "SELECT" || element.type === "checkbox")) {
    if (path.endsWith(".own") && element.checked) {
      const owner = getValue(path.slice(0, -4));
      owner.env = structuredClone(ui.env);
    }
    handleChangedPath(path, element.type === "checkbox" ? element.checked : element.value);
  }
});
for (const [id, load] of [["config-file", loadConfigFile], ["data-file", loadDataFile]]) {
  const input = document.getElementById(id);
  input.addEventListener("change", async () => {
    try {
      const file = input.files[0];
      if (!file) return;
      if (file.size > 18 * 1024 * 1024) throw new Error("文件超过 18 MB");
      load(JSON.parse((await file.text()).replace(/^\uFEFF/, "")));
    } catch (error) {
      toast("导入失败 · " + error.message, true);
    } finally {
      input.value = "";
    }
  });
}
const csvInput = document.getElementById("csv-file");
csvInput.addEventListener("change", async () => {
  try {
    const file = csvInput.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) throw new Error("CSV 超过 2 MB");
    importedResults = decodeCsv(await file.text());
    ui.tab = "data";
    drawLayout();
    toast("历史结果 CSV 已导入");
  } catch (error) {
    toast("导入失败 · " + error.message, true);
  } finally {
    csvInput.value = "";
  }
});
for (const element of document.querySelectorAll("[data-icon]")) element.innerHTML = icon(element.dataset.icon);
drawLayout();
if (startupMessage) toast(startupMessage, true);
