import { EVENT, bound, EPSILON } from "./rules.mjs";

export function procPackets(frame, event, result, random, allow = () => true) {
  if (result?.derived || (result && result.amount <= 0)) return [];
  const primary = result?.weight ?? 1;
  return frame.fx.procs.filter(proc => proc.event === event && allow(proc) &&
    (!proc.ifType || proc.ifType === result?.type)).flatMap(proc => {
    const probability = bound(proc.prob ?? 1, 0, 1);
    if (random && !proc.separateRolls && probability < 1 && random() >= probability) return [];
    const weight = primary * (random ? 1 : probability);
    if (!weight) return [];
    const count = proc.count ?? 1;
    const fixed = proc.damageRatio !== undefined ? (result.amount / primary) * proc.damageRatio : proc.fixed;
    const packet = { ...proc, atk: frame.attrs.atk, fixed, weight, source: frame.op.name,
      weak: frame.specs.weak && proc.type !== "injury" && proc.type !== "true", noCrit: proc.damageRatio !== undefined };
    return Array.from({ length: count }, () =>
      random && proc.separateRolls && probability < 1 && random() >= probability ? null : packet).filter(Boolean);
  });
}

export function addBattleLayers(ctx, rt, event, details = {}) {
  if (ctx.bonds.stackApplied) return;
  const field = {
    [EVENT.DEPLOY]: ["gar_event_onstart", "gar_event_battlestart", "gar_event_onstart_inrange"],
    [EVENT.SKILL_START]: ["gar_event_useskill"],
    [EVENT.DEFEAT]: details.personal === false ? ["gar_event_enemykilled_inrange"] :
      ["gar_event_enemykilled_inrange", "gar_event_selfkillenemy"],
    [EVENT.ELEMENT_BREAK]: ["gar_event_enemy_epbreak_inrange"],
    frozen: ["gar_event_enemy_abflag_inrange"],
    stunned: ["gar_event_allyenemy_sleepstun_inrange"],
  }[event] ?? [];
  const grow = (id, amount) => {
    if (ctx.bonds.view[id]?.active && ctx.bonds.view[id].stackable) rt.bondDelta[id] = (rt.bondDelta[id] ?? 0) + amount;
  };
  for (const entry of ctx.state.traits) {
    const recipient = entry.recipientTrait;
    const t = recipient && ctx.bondIds.has(entry.params.check_bond_id) ? recipient : entry;
    const p = t.params;
    if (t.effectType !== "ADD_BOND" || !field.includes(p.garrison_event_key) || p.bond_add_type !== "by_count") continue;
    if (p.check_ab_flag && p.check_ab_flag !== 16) continue;
    const count = (rt.traitCounters[t.id + "-count"] ?? 0) + 1;
    rt.traitCounters[t.id + "-count"] = count;
    const every = p.kill_count ?? p.check_cnt ?? 1;
    if (count % every !== 0) continue;
    const previous = rt.traitCounters[t.id] ?? 0;
    const step = Math.max(0, Math.min(p.bond_add_count, (p.max_add_count_per_battle ?? Infinity) - previous));
    if (!step) continue;
    const chosen = p.bond_type === "bond_by_id" ? p.bond_id.split(",") : p.bond_type === "bond_self" ? ctx.bondIds : [];
    for (const id of chosen) grow(id, step);
    rt.traitCounters[t.id] = previous + step;
  }
  if (event === EVENT.DEFEAT && details.personal !== false && ctx.bondIds.has("ursusShip")) {
    const ursus = ctx.bonds.view.ursusShip;
    if (ursus.active) {
      const p = ursus.effects[0].params;
      grow("ursusShip", ursus.phaseCount >= p.power_bond_char_cnt ? p["temp_bond_stack_cnt[power]"] : p.temp_bond_stack_cnt);
    }
  }
  if (event === EVENT.DAMAGE && !details.derived) for (const item of ctx.equipment) {
    const p = item.effects.find(entry => "temp_stack_count_add" in entry.params)?.params;
    if (!p) continue;
    const previous = rt.traitCounters[item.id] ?? 0;
    const step = Math.max(0, Math.min(p.temp_stack_count_add, p.temp_stack_count_max - previous));
    for (const id of ctx.bondIds) grow(id, step);
    rt.traitCounters[item.id] = previous + step;
  }
}

export function startSupportedBondBuffs(ctx, rt, time, deployed = false) {
  const harmony = ctx.bondIds.has("maniShip") && ctx.bonds.view.maniShip?.active;
  const apply = id => ctx.bonds.view[id]?.active && (ctx.bondIds.has(id) || harmony);
  const kaz = ctx.bonds.view.kazimierzShip;
  if (apply("kazimierzShip") && kaz.phaseCount >= 6 && ctx.env.strategy !== "band_kazimier") {
    rt.kazUntil = time + kaz.effects[0].params.ex_damage_duration;
  }
  const sag = ctx.bonds.view.sargonShip;
  if (apply("sargonShip")) {
    const p = sag.effects[0].params;
    const activations = deployed ? ctx.assumptions.teamCasts : 1;
    if (activations > 0) {
      rt.sargonStacks = Math.min(p.max_buff_stack_cnt, (time < rt.sargonUntil ? rt.sargonStacks : 0) + activations);
      rt.sargonUntil = time + p.base_time + p.time_per_stack * (sag.permanent + sag.temporary + (rt.bondDelta.sargonShip ?? 0));
    }
  }
}

export const ELEMENT_REACTION = Object.freeze({
  sanity: { label: "神经爆发", duration: 10, fixed: 6000 },
  water: { label: "侵蚀爆发", duration: 8, fixed: 5000 },
  burn: { label: "灼燃爆发", duration: 10, fixed: 7000 },
  dark: { label: "凋亡爆发", duration: 15, tick: n => 800 },
  anger: { label: "狂躁爆发", duration: 15, tick: n => 160 + 130 * n },
});

export function addElement(target, kind, amount, time, boss, recoveryRate = 1) {
  if (time < target.elementUntil - EPSILON || !(amount > 0) || !Object.hasOwn(ELEMENT_REACTION, kind)) return null;
  if (target.elementUntil > 0) {
    target.elementKind = null;
    target.elementUntil = 0;
    target.injury = {};
  }
  target.injury[kind] = (target.injury[kind] ?? 0) + amount;
  const info = ELEMENT_REACTION[kind];
  if (target.injury[kind] < (boss ? 2000 : 1000)) return null;
  target.elementKind = kind;
  target.elementUntil = time + info.duration / recoveryRate;
  if (kind === "water") target.defReduction += 120;
  return info;
}

export function adjustTargetStatus(target, status, now, enemy) {
  if (status.kind === "stun" && enemy.stunImmune || status.kind === "fear" && enemy.fearImmune) return false;
  if (status.kind === "cold" && target.statuses.cold > now && !enemy.frozenImmune) {
    target.statuses.frozen = Math.max(target.statuses.cold, now + status.duration, target.statuses.frozen ?? 0);
    delete target.statuses.cold;
    return true;
  }
  target.statuses[status.kind] = Math.max(target.statuses[status.kind] ?? 0, now + status.duration);
  return false;
}

export function targetAt(enemy, target, time) {
  const active = ["frozen", "stun", "fear", "bind", "slow", "cold", "palsy"].find(status => target.statuses[status] > time);
  return { ...enemy, status: active ?? (target.elementUntil > time ? "element" : enemy.status),
    elementActive: target.elementUntil > time || ["element", "burn", "dark", "sanity"].includes(enemy.status),
    elementKind: target.elementUntil > time ? target.elementKind : enemy.elementKind,
    remainingHp: target.remaining,
    initialDef: enemy.def,
    airborne: (enemy.airborne && !(target.statuses.grounded > time)) || target.statuses.levitate > time,
    bound: target.statuses.bind > time || enemy.status === "bind",
    slowed: target.statuses.slow > time || enemy.status === "slow",
    def: Math.max(0, enemy.def - target.defReduction),
  };
}

export function safeExternalSources(values) {
  if (!Array.isArray(values)) return [];
  return values.filter(value => value && ["physical", "arts", "true", "element"].includes(value.type) &&
    Number.isFinite(value.fixed) && value.fixed >= 0 && value.fixed <= 1e8 &&
    Number.isFinite(value.every) && value.every >= 0.05 &&
    (value.start === undefined || Number.isFinite(value.start) && value.start >= 0)).slice(0, 12).map(value => ({
      name: String(value.name || "独立来源").slice(0, 40), type: value.type, fixed: value.fixed, every: value.every,
      start: value.start ?? 0, kind: value.kind === "summon" ? "summon" : "environment",
    }));
}
