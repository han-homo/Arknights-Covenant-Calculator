import { normalizeStackPlan, stackPlanUnit, stackTraitKind, stackSplit, stackFront, stackBattleEvent, STACK_SOURCE } from "./stack-traits.mjs";
import { settleStackPhases } from "./stack-settlement.mjs";

function capTargets(giver, field, p) {
  const filtered = stackSplit(p.filter_bond_ids);
  const shares = receiver => [...receiver.ids].some(id => p.filter_bond_by_self ? giver.ids.has(id) : filtered.includes(id));
  if (p.use_global_range) return field.filter(receiver => receiver.key !== giver.key && shares(receiver));
  if (p.range_id === "1-1") return field.filter(receiver =>
    (receiver.key === giver.key || stackFront(giver, receiver)) && shares(receiver));
  return field.filter(receiver => receiver.key !== giver.key && giver.point && receiver.point &&
    Math.max(...giver.point.map((coord, axis) => Math.abs(coord - receiver.point[axis]))) === 1);
}

export function calculateStackPlan(bonds, rawUnits, config, strategy, { maximum = false } = {}) {
  const plan = normalizeStackPlan(config);
  const units = rawUnits.map(stackPlanUnit);
  const field = units.filter(u => !u.bench && (!plan.boardOnly || u.point));
  const reserve = units.filter(u => u.bench);
  const rows = [];
  const warnings = [];
  const uncertain = new Set();
  const totals = Object.fromEntries(Object.values(bonds).map(b => [b.id, { permanent: b.permanent, temporary: b.temporary }]));
  const boosts = new Map(field.map(u => [u.key, { caps: new Map(), grant: null, extra: null }]));
  const sources = units.filter(unit => unit.bench || !plan.boardOnly || unit.point)
    .flatMap(unit => unit.traits.map(trait => ({ unit, trait, kind: stackTraitKind(trait) })));
  const push = (unit, trait, bond, stage, data = {}) => rows.push({
    unit: unit.name, key: unit.key, receiver: data.receiver ?? unit.name, receiverKey: data.receiverKey ?? unit.key,
    trait: trait.id, text: trait.text,
    bond, stage, source: trait.source ?? STACK_SOURCE, uses: data.uses ?? 0, per: data.per ?? null,
    event: data.event ?? "", required: data.required ?? null,
    baseCap: data.baseCap ?? null, cap: data.cap ?? null, permanent: data.permanent ?? 0,
    temporary: data.temporary ?? 0, extra: data.extra ?? 0, note: data.note ?? "",
  });
  const emit = (unit, trait, ids, stage, data, requiresActive = true) => {
    if (!ids.length) {
      push(unit, trait, "", stage, { ...data, permanent: 0, temporary: 0, extra: 0, note: data.note || "无匹配盟约或目标" });
      return;
    }
    for (const id of new Set(ids)) {
      if (!bonds[id]) continue;
      const applies = bonds[id].stackable && (!requiresActive || bonds[id].active);
      if (applies && data.pending) uncertain.add(id);
      const entry = applies ? data : { ...data, permanent: 0, temporary: 0, extra: 0,
        note: bonds[id].stackable ? "盟约未激活" : "该盟约无计入输出的层数" };
      totals[id].permanent += entry.permanent ?? 0;
      totals[id].temporary += entry.temporary ?? 0;
      push(unit, trait, id, stage, entry);
    }
  };
  const warnPosition = unit => {
    if (!unit.point) warnings.push(unit.name + "缺少坐标，站位效果只结算可确定的对象");
  };
  if (field.filter(u => u.point).length > new Set(field.flatMap(u => u.point ? [u.point.join(",")] : [])).size)
    warnings.push("阵容存在重叠坐标，请按不同格填写");

  const stronger = (existing, effect, key) => !existing || effect.params[key] > existing.effect.params[key];
  for (const { unit, trait, kind } of sources) {
    if (unit.bench || !["extra", "grant", "cap"].includes(kind) || trait.params.check_bond_id) continue;
    const p = trait.params;
    if (!p.use_global_range) warnPosition(unit);
    const recipients = kind === "cap" ? capTargets(unit, field, p) : field.filter(other => stackFront(unit, other));
    if (!recipients.length) push(unit, trait, "", "战斗增幅", { note: "无范围内的合格对象" });
    for (const receiver of recipients) {
      const target = boosts.get(receiver.key);
      const effect = trait.recipientTrait ?? trait;
      if (kind === "cap") {
        const family = p.filter_bond_ids ?? p.range_id ?? "共盟约";
        const prev = target.caps.get(family);
        if (!prev || (prev.max_factor ?? prev.max_add) < (p.max_factor ?? p.max_add)) target.caps.set(family, p);
      }
      if (kind === "extra" && stronger(target.extra, effect, "extra_cnt")) target.extra = { unit, effect };
      if (kind === "grant" && stronger(target.grant, effect, "bond_add_count")) target.grant = { unit, effect };
      push(unit, trait, "", "战斗增幅", { receiver: receiver.name, receiverKey: receiver.key,
        per: effect.params.extra_cnt ?? effect.params.bond_add_count ?? p.max_add,
        baseCap: effect.params.max_add_count_per_battle ?? null,
        note: p.max_factor ? "战斗上限 +" + Math.round(p.max_factor * 100) + "%" :
          p.max_add ? "战斗上限 +" + p.max_add : kind === "extra" ? "额外层数独立于基础上限" : "授予开技叠层特质" });
    }
  }

  const finish = settleStackPhases({ plan, bonds, totals, field, reserve, emit, push, warnPosition, warnings }, sources);

  function battleRule(unit, trait) {
    const p = trait.params;
    const link = boosts.get(unit.key) ?? { caps: new Map(), extra: null };
    const capMods = [...link.caps.values()];
    const flat = capMods.reduce((sum, m) => sum + (m.max_add ?? 0), 0);
    const rate = capMods.reduce((sum, m) => sum + (m.max_factor ?? 0), 0);
    const baseCap = p.max_add_count_per_battle ?? null;
    const rawCap = (plan.flatFirst ? baseCap + flat : baseCap) * (1 + rate) + (plan.flatFirst ? 0 : flat);
    const cap = baseCap == null ? null : Math[plan.rounding](Number(rawCap.toFixed(9)));
    const event = stackBattleEvent(p);
    const every = p.kill_count ?? p.check_cnt ?? 1;
    const per = p.bond_add_count ?? p.temp_stack_count_add ?? 0;
    const adjacent = p.bond_type === "bond_allinrange" ? field.find(other => stackFront(unit, other, -1)) : null;
    if (p.bond_type === "bond_allinrange") warnPosition(unit);
    const ids = p.bond_type === "bond_allinrange" ? [...(adjacent?.ids ?? [])] :
      p.bond_id ? stackSplit(p.bond_id) : [...unit.ids];
    const required = cap != null && per > 0 && event !== "start" ? Math.ceil(cap / per) * every : null;
    return { event, every, per, cap, baseCap, required, ids, recipient: adjacent ?? unit, link };
  }

  const needs = new Map();
  function battleCount(unit, event) {
    if (event === "start") return 1;
    const input = unit.events[event] ?? 0;
    if (!maximum) return input;
    const limit = unit.limits[event];
    return limit == null ? Math.max(input, needs.get(unit.key)?.[event] ?? 0) : Math.max(input, limit);
  }

  function battle(unit, trait, donor = unit, linkedUses) {
    const p = trait.params;
    const { event, every, per, cap, baseCap, required, ids, recipient, link } = battleRule(unit, trait);
    const count = linkedUses ?? battleCount(unit, event);
    const uses = Math.floor(count / every);
    const base = Math.min(cap ?? Infinity, uses * per);
    const extraUses = plan.bonusAfterCap ? uses : Math.min(uses, Math.ceil(base / (per || 1)));
    const pending = maximum && linkedUses == null && event && event !== "start" && unit.limits[event] == null &&
      (cap == null || Boolean(plan.bonusAfterCap && link.extra));
    emit(donor, trait, ids, "战斗", { uses, per, baseCap, cap, event, required, pending,
      receiver: recipient.name, receiverKey: recipient.key,
      permanent: p.bond_add_as_tmp ? 0 : base, temporary: p.bond_add_as_tmp ? base : 0,
      note: pending ? "需填写本轮事件次数上限" : every > 1 ? "按黑板每 " + every + " 次触发" : "" });
    if (link.extra && extraUses > 0) {
      const bonus = extraUses * link.extra.effect.params.extra_cnt;
      emit(link.extra.unit, link.extra.effect, ids, "战斗额外", { receiver: unit.name, receiverKey: unit.key, uses: extraUses,
        per: link.extra.effect.params.extra_cnt, permanent: p.bond_add_as_tmp ? 0 : bonus,
        temporary: p.bond_add_as_tmp ? bonus : 0, extra: bonus, note: "与基础计数独立" });
    }
    if (p.switch_bond_id && donor.key === unit.key) {
      const eligible = stackSplit(p.switch_bond_id);
      const receiver = reserve.findLast(other => eligible.every(id => other.ids.has(id)));
      if (receiver) battle(receiver, { ...trait, params: { ...p, switch_bond_id: undefined } }, donor, Math.min(1, count));
      if (count > 0) warnings.push("临光召援按整备名单最后一位同时满足指定盟约的干员结算一次");
    }
  }

  const globalGrants = sources.filter(row => row.kind === "grant" && !row.unit.bench && row.trait.params.check_bond_id);
  const jobs = [];
  for (const unit of field) {
    for (const trait of unit.traits.filter(t => stackTraitKind(t) === "battle")) jobs.push({ unit, trait });
    const grant = boosts.get(unit.key).grant;
    if (grant) jobs.push({ unit, trait: grant.effect, donor: grant.unit });
    for (const { unit: giver, trait } of globalGrants)
      if (unit.ids.has(trait.params.check_bond_id)) jobs.push({ unit, trait: trait.recipientTrait, donor: giver });
    for (const gear of unit.equipment) for (const part of gear.effects) {
      const p = part.params;
      if (p.temp_stack_count_add) jobs.push({ unit, trait: { id: gear.id, text: gear.name, source: gear.source, params: {
        ...p, bond_add_as_tmp: 1, max_add_count_per_battle: p.temp_stack_count_max,
      } } });
    }
  }
  if (maximum) for (const { unit, trait } of jobs) {
    const rule = battleRule(unit, trait);
    if (rule.required != null && rule.ids.some(id => bonds[id]?.active && bonds[id].stackable)) {
      const limits = needs.get(unit.key) ?? {};
      limits[rule.event] = Math.max(limits[rule.event] ?? 0, rule.required);
      needs.set(unit.key, limits);
    }
  }
  const ursus = bonds.ursusShip;
  const ursusMod = sources.filter(row => row.kind === "ursus" && !row.unit.bench)
    .sort((a, b) => b.trait.params.ex_bond_cnt - a.trait.params.ex_bond_cnt)[0];
  if (ursus?.active) for (const unit of field.filter(u => u.ids.has(ursus.id))) {
    const p = ursus.effects[0].params;
    const powered = ursus.phaseCount >= p.power_bond_char_cnt;
    const per = powered ? p["temp_bond_stack_cnt[power]"] : p.temp_bond_stack_cnt;
    const uses = battleCount(unit, "kills");
    const pending = maximum && unit.limits.kills == null;
    const extra = ursusMod?.trait.params[powered ? "ex_bond_cnt[power]" : "ex_bond_cnt"] ?? 0;
    if (uses || pending) {
      emit(unit, { id: ursus.id, text: "乌萨斯盟约击倒叠层", source: ursus.source }, [ursus.id], "战斗", { uses, per, temporary: uses * per, pending,
        note: pending ? "需填写本轮击倒上限" : "" });
      if (extra) emit(ursusMod.unit, ursusMod.trait, [ursus.id], "战斗额外",
        { receiver: unit.name, receiverKey: unit.key, uses, per: extra, temporary: uses * extra, extra: uses * extra });
    }
  }
  for (const { unit, trait, donor } of jobs) battle(unit, trait, donor);
  if (strategy?.id === "band_takecare") {
    const per = strategy.effects[0].params.layer + Number(plan.shopLevel >= 3) + Number(plan.shopLevel >= 5);
    const giver = { name: strategy.name + " · 重点监护", key: strategy.id };
    const trait = { id: strategy.id, text: strategy.description, source: strategy.source };
    const eligible = unit => [...unit.ids].filter(id => bonds[id]?.active && bonds[id].stackable).length;
    for (const group of Map.groupBy(field, unit => unit.tier).values()) {
      const recipients = maximum ? [group.reduce((best, unit) => eligible(unit) > eligible(best) ? unit : best)] : group;
      for (const unit of recipients) {
        const uses = maximum ? 1 : 1 / group.length;
        emit(giver, trait, [...unit.ids], "开战策略", { receiver: unit.name, receiverKey: unit.key, uses, per, permanent: uses * per,
          note: maximum ? "每阶择一，按全盟约合计最高的随机结果" : "同等阶内等概率的期望" });
      }
    }
  }
  finish();
  const gains = {};
  for (const row of rows) if (row.bond && row.permanent + row.temporary > 0)
    gains[row.bond] = (gains[row.bond] ?? 0) + row.permanent + row.temporary;
  return { totals, gains, uncertain, rows, units, warnings: [...new Set(warnings)] };
}
