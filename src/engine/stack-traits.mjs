import { integerInput } from "./rules.mjs";

export const STACK_SOURCE = "https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录/干员数据库";
export const stackEvents = Object.freeze({
  gain: "获得次数", priorGains: "角峰此前触发次数", deploy: "本人部署次数", casts: "本人开技次数",
  kills: "本人击倒次数", nearKills: "范围内敌人被击倒", freeze: "范围内冻结次数",
  fear: "范围内恐惧次数", sleepStun: "周围八格沉睡／晕眩次数", element: "范围内元素爆发次数",
  nearDeploy: "范围内友方部署次数", falls: "本人倒地／傀儡替换次数", switches: "成功召援次数",
  gearHits: "补剂有效伤害次数", sale: "售出价格",
});

const battleEventKeys = {
  gar_event_battlestart: "start", gar_event_onstart: "deploy", gar_event_useskill: "casts",
  gar_event_selfkillenemy: "kills", gar_event_enemykilled_inrange: "nearKills",
  gar_event_allyenemy_sleepstun_inrange: "sleepStun", gar_event_enemy_epbreak_inrange: "element",
  gar_event_onstart_inrange: "nearDeploy", gar_event_selfdead: "falls",
};

const serverStackTypes = new Set([
  "SERVER_ADD_BOND", "SERVER_ADD_BOND_CHESS_ALL", "SERVER_ADD_BOND_UPGRADE_LAYER",
  "SERVER_ADD_BOND_METHOD", "SERVER_ADD_BOND_ACTIVATED_MOST_LAYER", "SERVER_ADD_BOND_POSITION",
  "SERVER_ADD_BOND_POSITION_COUNT_SELL_PRICE", "SERVER_ADD_ACTIVATED_BOND_BY_ALIVE_CHAR",
  "SERVER_ADD_BOND_BOARD_EQUIP_CHAR", "SERVER_ADD_BOND_IN_HAND", "SERVER_ADD_BOND_BOARD_SELL_PRICE",
  "SERVER_ADD_BOND_ROUND_COIN_COST", "SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER",
  "SERVER_GAIN_BOND_LAYER_BY_REFRESH_CNT", "SERVER_CONVERT_TEMP_BOND", "SERVER_CONVERT_TEMP_BOND_BY_BOND_CHAR",
  "SERVER_TRIGGER_ANOTHER", "SERVER_TRIGGER_FRONT_COUNT", "SERVER_FRONT_SAME_EFFECT_PREP_FIN",
]);

export const stackDirections = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] };
export const stackSplit = ids => typeof ids === "string" ? ids.split(",").filter(Boolean) : [];
const stackCount = (n, fallback = 0) => integerInput(n, fallback, 0, 1000);

export function stackPoint(value) {
  return /^\s*(-?\d{1,2})\s*[,，]\s*(-?\d{1,2})\s*$/.exec(typeof value === "string" ? value : "")?.slice(1).map(Number) ?? null;
}

export function cleanStackUnit(data = {}) {
  const cleanCounts = input => Object.fromEntries(Object.keys(stackEvents).flatMap(key =>
    input?.[key] == null || input[key] === "" ? [] : [[key, stackCount(input[key])]]));
  return { stackEvents: cleanCounts(data.stackEvents), stackLimits: cleanCounts(data.stackLimits),
    stackPos: typeof data.stackPos === "string" ? data.stackPos.slice(0, 24) : "",
    stackFacing: Object.hasOwn(stackDirections, data.stackFacing) ? data.stackFacing : "right" };
}

export function normalizeStackPlan(data = {}) {
  return { apply: !!data.apply, boardOnly: !!data.boardOnly, basis: data.basis === "maximum" ? "maximum" : "current", prep: data.prep !== false, nextPrep: !!data.nextPrep, bonusAfterCap: !!data.bonusAfterCap,
    flatFirst: !!data.flatFirst, rounding: ["floor", "round", "ceil"].includes(data.rounding) ? data.rounding : "floor",
    shopLevel: integerInput(data.shopLevel, 1, 1, 6), refreshes: stackCount(data.refreshes),
    obtained: stackCount(data.obtained), spent: stackCount(data.spent), survivors: integerInput(data.survivors, 0, 0, 26),
    lead: cleanStackUnit(data.lead ?? {}),
  };
}

export function stackTraitKind(trait) {
  const p = trait.params;
  if (trait.recipientTrait?.params.extra_cnt) return "extra";
  if (trait.recipientTrait?.params.bond_add_type === "by_count") return "grant";
  if (p.key?.endsWith("bondstackmax") && (p.max_factor || p.max_add)) return "cap";
  if (p.ex_bond_cnt && p.key?.endsWith("ursusexbondcnt")) return "ursus";
  if (p.bond_add_type === "by_count") return "battle";
  return serverStackTypes.has(trait.effectType) ? "server" : null;
}

export function traitBonds(trait, own, kind) {
  const p = trait.params;
  if (kind === "ursus") return ["ursusShip"];
  if (kind === "cap") return stackSplit(p.filter_bond_ids);
  const fixed = stackSplit(p.bond_id ?? p.bond ?? trait.recipientTrait?.params.bond_id);
  if (fixed.length && fixed[0] !== "SELF") return fixed;
  return ["bond_self", "bond_allinrange"].includes(p.bond_type) || p.bond === "SELF" ||
    trait.effectType === "SERVER_ADD_BOND_CHESS_ALL" ? [...own] : [];
}

export function stackCatalogue(db, phase = "initial") {
  return db.operators.flatMap(op => {
    const state = op.states[phase];
    const rules = state.traits.filter(stackTraitKind).map(trait => {
      const kind = stackTraitKind(trait);
      const p = trait.params;
      const actual = trait.recipientTrait?.params ?? p;
      return { trait, kind, bonds: traitBonds(trait, state.bonds, kind),
        per: actual.bond_add_count ?? actual.extra_cnt ?? p.layer ?? p.count,
        cap: actual.max_add_count_per_battle ?? p.max ?? p.max_layer ??
          (trait.effectType === "SERVER_ADD_ACTIVATED_BOND_BY_ALIVE_CHAR" ? p.max_count : null) };
    });
    return rules.length ? [{ op, state, rules }] : [];
  });
}

export function stackPlanUnit(unit) {
  const input = cleanStackUnit(unit.input ?? {});
  return { ...unit, events: { deploy: 1, ...input.stackEvents }, limits: input.stackLimits,
    point: unit.bench ? null : stackPoint(input.stackPos),
    facing: stackDirections[input.stackFacing], traits: unit.record.traits.filter(stackTraitKind) };
}

export function stackFront(source, receiver, offset = 1) {
  if (!source.point || !receiver.point || source.key === receiver.key) return false;
  return source.point.every((coord, axis) => coord + source.facing[axis] * offset === receiver.point[axis]);
}

export function stackBattleEvent(p) {
  if (p.switch_bond_id) return "switches";
  if (p.garrison_event_key === "gar_event_enemy_abflag_inrange") return p.check_ab_flag === 33 ? "fear" : "freeze";
  return battleEventKeys[p.garrison_event_key] ?? (p.temp_stack_count_add ? "gearHits" : "");
}

export function usableStackEvents(unit, units) {
  const keys = new Set();
  if (unit.traits.some(t => t.trigger === "SERVER_GAIN")) keys.add("gain");
  if (unit.traits.some(t => t.effectType === "SERVER_ADD_BOND_UPGRADE_LAYER")) keys.add("priorGains");
  for (const trait of unit.traits) {
    const event = stackBattleEvent(trait.params);
    if (event && event !== "start") keys.add(event);
  }
  if (unit.ids.has("ursusShip") || units.some(other => other.traits.some(t => t.params.check_bond_id && unit.ids.has(t.params.check_bond_id))))
    keys.add("kills");
  if (!unit.bench && units.some(other => !other.bench && other.key !== unit.key &&
    (!unit.point || stackFront(other, unit)) && other.traits.some(t => t.id.startsWith("garrison_122_")))) keys.add("casts");
  if (unit.equipment.some(gear => gear.effects.some(part => part.params.temp_stack_count_add))) keys.add("gearHits");
  if (units.some(other => other.traits.some(t => t.effectType.includes("PRICE")))) keys.add("sale");
  return [...keys];
}
