import { COMBAT_FPS, TRAINING_FPS, integerInput, normalizeAssumptions, normalizeEnemy } from "../engine/rules.mjs";
import { safeExternalSources } from "../engine/combat-effects.mjs";
import { cleanStackUnit, normalizeStackPlan, stackDirections, stackPoint } from "../engine/stack-traits.mjs";

const STORE_KEY = "regulation-dps-workbench-v1";
const LIBRARY_KEY = "regulation-dps-library-v1";
export const categories = { preset: "固定干员", slot: "原型槽位", backup: "原型补位", custom: "本地自选", candidate: "自选候选", special: "策略专属" };
export const tierText = ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ"];
export const statusNames = { normal: "常态", cold: "寒冷", frozen: "冻结", stun: "晕眩",
  fear: "恐惧", slow: "停顿", bind: "束缚", palsy: "麻痹", tremble: "战栗", element: "元素爆发",
  burn: "灼燃爆发", dark: "凋亡爆发", sanity: "神经爆发" };
export const metricNames = { normal: "普通 DPS", skill: "技能 DPS", cycle: "全周期 DPS", cumulative: "累计伤害" };
export const qualityNames = { base: "基础", advanced: "进阶", combo: "组合" };
export const bondCategory = { core: "核心", additional: "附加", special: "特殊" };
const graphKinds = ["bondDps", "bondAtk", "def", "res", "time", "mix"];
const tabs = ["single", "compare", "rank", "equipment", "stacks", "details", "data"];

export function createConfig(operator = "char_367_swllow", state = "initial", equipment = []) {
  return { operator, state, skill: "default", module: "default", moduleRank: "", cultivate: 0,
    potential: 0, trust: 0, normalFrames: 0, skillFrames: 0, equipment };
}

function defaultEnvironment() {
  return {
    analysisMode: "static", bondMode: "manual",
    bonds: { preciShip: { count: 3, permanent: 75, temporary: 0 } },
    lineup: [], difficulty: "", strategy: "", enemyId: "", enemy: normalizeEnemy({ def: 450, res: 30 }),
    assumptions: normalizeAssumptions({ seconds: 60 }), stackPlan: normalizeStackPlan(), external: [],
  };
}

export function defaultState() {
  return {
    tab: "single", graph: "bondDps", graphBond: "preciShip", graphLayers: "0, 25, 50, 75, 100, 200, 300, 500",
    config: createConfig("char_367_swllow", "initial", ["chess_item_3_09_e_a"]),
    env: defaultEnvironment(),
    compare: { metric: "cycle", series: "damage", rows: [
      { config: createConfig(), own: false, env: defaultEnvironment() },
      { config: createConfig("char_140_whitew"), own: false, env: defaultEnvironment() },
      { config: createConfig("char_274_astesi"), own: false, env: defaultEnvironment() },
    ] },
    rank: { state: "initial", bond: "preciShip", profession: "", tier: "", count: 3,
      levels: "0, 25, 50, 100, 200, 300, 500", metric: "cycle", page: 0 },
    loadouts: [[], ["chess_item_3_09_e_a"], ["chess_item_5_01_e_a"]],
    stackView: { bond: "", phase: "initial", query: "", boardOperator: "char_171_bldsk",
      boardPhase: "initial", boardFacing: "right", boardSelected: "" },
    dataView: { group: "operators", query: "", picked: "", phase: "initial", page: 0 },
  };
}

function asObject(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function asText(value, fallback = "", max = 180) { return typeof value === "string" ? value.slice(0, max) : fallback; }
function among(value, options, fallback) { return options.includes(value) ? value : fallback; }

function validEquipment(values, db) {
  return Array.isArray(values) ? values.slice(0, 6).map(id => db.equipment.some(item => item.id === id) ? id : "") : [];
}

export function rescaleFrames(frames, sourceFps, targetFps) {
  return frames > 0 ? Math.min(3600, Math.max(1, Math.round(frames * targetFps / sourceFps))) : 0;
}

function cleanConfig(input, fallback, db, oldFps) {
  const config = asObject(input);
  const op = db.operators.find(item => item.id === config.operator) ?? db.operators.find(item => item.id === fallback.operator) ?? db.operators[0];
  const state = config.state === "elite" ? "elite" : "initial";
  const skill = ["default", "none", ...op.states[state].skills.map(item => item.id)];
  const readFrames = key => {
    const count = integerInput(config[key], 0, 0, 3600);
    return oldFps ? rescaleFrames(count, oldFps, COMBAT_FPS) : count;
  };
  return { operator: op.id, state, skill: among(config.skill, skill, "default"),
    module: among(config.module, ["default", "none", ...op.modules.map(item => item.id)], "default"),
    moduleRank: config.moduleRank === "" || config.moduleRank === undefined ? "" : integerInput(config.moduleRank, 1, 1, 3),
    trust: integerInput(config.trust, 0, 0, 100), potential: integerInput(config.potential, 0, 0, op.potentials.length),
    cultivate: integerInput(config.cultivate, 0, 0, db.cultivation.length - 1),
    normalFrames: readFrames("normalFrames"),
    skillFrames: readFrames("skillFrames"), equipment: validEquipment(config.equipment, db) };
}

function cleanEnvironment(input, db) {
  const env = asObject(input);
  const bonds = {};
  for (const bond of db.bonds) {
    const row = asObject(asObject(env.bonds)[bond.id]);
    if (!Object.keys(row).length) continue;
    bonds[bond.id] = { count: integerInput(row.count, 0), permanent: integerInput(row.permanent, 0),
      temporary: integerInput(row.temporary, 0) };
  }
  const lineup = (Array.isArray(env.lineup) ? env.lineup.slice(0, 26) : []).filter(row => row && db.operators.some(op => op.id === row.operator))
    .map(row => ({ operator: row.operator, state: row.state === "elite" ? "elite" : "initial", bench: !!row.bench,
      equipment: validEquipment(row.equipment, db), ...cleanStackUnit(row) }));
  const assumptions = normalizeAssumptions(asObject(env.assumptions));
  if (env.assumptions?.fps === undefined && env.assumptions?.silverHitFrames !== undefined)
    assumptions.silverHitFrames = rescaleFrames(assumptions.silverHitFrames, TRAINING_FPS, assumptions.fps);
  return {
    analysisMode: env.analysisMode === "timeline" ? "timeline" : "static",
    bondMode: env.bondMode === "lineup" ? "lineup" : "manual",
    enemy: normalizeEnemy(asObject(env.enemy)), assumptions,
    bonds, lineup, stackPlan: normalizeStackPlan(asObject(env.stackPlan)), external: safeExternalSources(env.external),
    enemyId: db.enemies.some(e => e.id === env.enemyId) ? env.enemyId : "",
    difficulty: db.modes.some(mode => mode.id === env.difficulty) ? env.difficulty : "",
    strategy: db.strategies.some(s => s.id === env.strategy) ? env.strategy : "",
  };
}

export function cleanUI(input, db) {
  const root = asObject(input);
  const fresh = defaultState();
  const compare = asObject(root.compare);
  const rank = asObject(root.rank);
  const dataView = asObject(root.dataView);
  const legacyFps = env => env?.assumptions?.fps === undefined ? TRAINING_FPS : 0;
  const groups = ["operators", "bonds", "equipment", "strategies", "enemies", "tokens"];
  return {
    tab: among(root.tab, tabs, "single"), graph: among(root.graph, graphKinds, "bondDps"),
    graphBond: among(root.graphBond, db.bonds.map(b => b.id), fresh.graphBond),
    graphLayers: asText(root.graphLayers, fresh.graphLayers, 300),
    config: cleanConfig(root.config ?? fresh.config, fresh.config, db, legacyFps(root.env)), env: cleanEnvironment(root.env ?? fresh.env, db),
    compare: { metric: among(compare.metric, Object.keys(metricNames), fresh.compare.metric),
      series: among(compare.series, ["damage", "dps"], "damage"),
      rows: (Array.isArray(compare.rows) && compare.rows.length ? compare.rows.slice(0, 8) : fresh.compare.rows)
        .filter(row => row && typeof row === "object").map(row => ({
          config: cleanConfig(row.config, fresh.config, db, legacyFps(row.own ? row.env : root.env)), env: cleanEnvironment(row.env ?? fresh.env, db), own: !!row.own,
        })) },
    rank: { state: rank.state === "elite" ? "elite" : "initial", bond: among(rank.bond, ["", ...db.bonds.map(b => b.id)], fresh.rank.bond),
      profession: asText(rank.profession), tier: among(rank.tier, ["", "1", "2", "3", "4", "5", "6"], ""),
      count: integerInput(rank.count, fresh.rank.count), levels: asText(rank.levels, fresh.rank.levels, 300),
      metric: among(rank.metric, Object.keys(metricNames), fresh.rank.metric), page: integerInput(rank.page, 0, 0, 1000) },
    loadouts: (Array.isArray(root.loadouts) && root.loadouts.length ? root.loadouts.slice(0, 4) : fresh.loadouts)
      .map(items => validEquipment(items, db)),
    stackView: { bond: among(root.stackView?.bond, ["", ...db.bonds.map(b => b.id)], ""),
      phase: root.stackView?.phase === "elite" ? "elite" : "initial", query: asText(root.stackView?.query, "", 60),
      boardOperator: db.operators.some(op => op.id === root.stackView?.boardOperator) ?
        root.stackView.boardOperator : db.operators.find(op => op.id === fresh.stackView.boardOperator)?.id ?? db.operators[0]?.id,
      boardPhase: root.stackView?.boardPhase === "elite" ? "elite" : "initial",
      boardFacing: among(root.stackView?.boardFacing, Object.keys(stackDirections), "right"),
      boardSelected: stackPoint(root.stackView?.boardSelected)?.join(",") ?? "" },
    dataView: { group: among(dataView.group, groups, "operators"), query: asText(dataView.query, "", 60),
      picked: asText(dataView.picked), phase: dataView.phase === "elite" ? "elite" : "initial",
      page: integerInput(dataView.page, 0, 0, 1000) },
  };
}

export function loadStored(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); }
  catch { return null; }
}

export function persistUI(ui) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(ui)); return true; }
  catch { return false; }
}

export function readStoredUI(db) { return cleanUI(loadStored(STORE_KEY), db); }

const cleanId = /^[A-Za-z0-9_@:.\-]+$/;
const panelFields = ["atk", "def", "hp", "res", "aspd", "interval", "sp", "block"];
function dataOperatorIsValid(record, db) {
  const known = new Set(db.bonds.map(bond => bond.id));
  if (!(record && typeof record.id === "string" && typeof record.charId === "string" && cleanId.test(record.id) && cleanId.test(record.charId) &&
      typeof record.name === "string" && record.name.length > 0 && Number.isInteger(record.tier) &&
      record.tier >= 1 && record.tier <= 6 && typeof record.branchId === "string")) return false;
  return ["initial", "elite"].every(key => {
    const s = record.states?.[key];
    return s && panelFields.every(field => Number.isFinite(s.panel?.[field]) && s.panel[field] >= 0) &&
      s.panel.interval > 0 && Number.isInteger(s.phase) && s.phase >= 0 && s.phase <= 2 && Number.isFinite(s.actualLevel) &&
      Number.isInteger(s.slots) && s.slots >= 0 && s.slots <= 6 && Array.isArray(s.bonds) &&
      s.bonds.every(id => known.has(id)) && Array.isArray(s.skills) && s.skills.every(skill =>
        skill && typeof skill.id === "string" && typeof skill.name === "string" &&
        Number.isFinite(skill.spCost) && Number.isFinite(skill.initialSp) && Number.isFinite(skill.duration) &&
        skill.params && typeof skill.params === "object");
  });
}

export function applyLocalData(db, input) {
  const data = asObject(input);
  if (data.schema !== 1 || (data.season ?? data.meta?.id) !== db.meta.id) {
    throw new Error("资料版本须为 schema 1 和 " + db.meta.id);
  }
  const operators = (Array.isArray(data.operators) ? data.operators : []).map(record => {
    if (!dataOperatorIsValid(record, db)) throw new Error("干员资料缺少合法面板、技能或盟约字段");
    const states = {};
    for (const key of ["initial", "elite"]) {
      const s = record.states[key];
      states[key] = { ...s, traits: [], talents: [], module: null, moduleLevel: 0 };
    }
    return { ...record, states, userImported: true, verified: false, category: "custom",
      modules: [], potentials: [], trust: {}, tokens: [] };
  });
  const enemies = (Array.isArray(data.enemies) ? data.enemies : []).map(record => {
    if (!record || typeof record.id !== "string" || !cleanId.test(record.id) || typeof record.name !== "string" ||
        !Number.isFinite(record.panel?.def) || !Number.isFinite(record.panel?.res)) {
      throw new Error("敌人资料至少需要合法 ID、名称、防御和法抗");
    }
    return { ...record, userImported: true, verified: false, scope: "local" };
  });
  if (!operators.length && !enemies.length) throw new Error("资料文件至少需要一条干员或敌人记录");
  const merge = (base, incoming) => [...new Map([...base, ...incoming].map(row => [row.id, row])).values()];
  return { ...db, operators: merge(db.operators, operators), enemies: merge(db.enemies, enemies),
    imported: operators.length + enemies.length };
}

export function localLibrary() { return loadStored(LIBRARY_KEY); }
export function persistLibrary(value) {
  try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(value)); return true; }
  catch { return false; }
}
export function clearLibrary() {
  try { localStorage.removeItem(LIBRARY_KEY); }
  catch { /* The in-memory library can still be cleared. */ }
}

export function parseLayers(raw, fallback = [0, 25, 50, 100, 200, 300, 500]) {
  const parsed = String(raw).trim().split(/[\s,，、]+/).filter(Boolean)
    .map(item => Number(item)).filter(n => Number.isSafeInteger(n) && n >= 0);
  return parsed.length ? [...new Set(parsed)].sort((a, b) => a - b).slice(0, 32) : fallback;
}

export function downloadFile(name, contents, type) {
  const address = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.download = name;
  link.href = address;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 2000);
}

export function decodeCsv(input) {
  const text = input.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else field += char;
    } else if (char === "," || char === "\n" || char === "\r") {
      row.push(field);
      field = "";
      afterQuote = false;
      if (char !== ",") {
        if (char === "\r" && text[i + 1] === "\n") i++;
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
      }
    } else if (!field && !afterQuote && char === '"') quoted = true;
    else {
      if (afterQuote || char === '"') throw new Error("CSV 引号格式无效");
      field += char;
    }
  }
  if (quoted) throw new Error("CSV 最后一行的引号未闭合");
  if (field || row.length || afterQuote) rows.push([...row, field]);
  if (!rows.length || rows[0].length < 2 || rows[0].length > 40 ||
      rows.some(entry => entry.length !== rows[0].length)) throw new Error("CSV 须有表头且每行列数一致");
  return rows;
}

export function encodeCsv(rows) {
  const quote = input => {
    if (input === undefined || input === null || typeof input === "number" && !Number.isFinite(input)) return '""';
    const raw = typeof input === "string" && /^[=+@\-\t\r]/.test(input) ? "'" + input : String(input);
    return '"' + raw.replaceAll('"', '""') + '"';
  };
  return "\ufeff" + rows.map(row => row.map(quote).join(",")).join("\r\n");
}
