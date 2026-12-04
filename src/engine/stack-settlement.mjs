import { stackFront, traitBonds } from "./stack-traits.mjs";

export function settleStackPhases(ctx, sources) {
  const { plan, bonds, totals, field, reserve, emit, push, warnPosition, warnings } = ctx;
  const acquisitions = new Map();

  function acquisition(unit, trait, donor = unit, count = unit.events.gain ?? 0) {
    const p = trait.params;
    const invest = bonds.investShip;
    const investLayers = (totals.investShip?.permanent ?? 0) + (totals.investShip?.temporary ?? 0);
    const boosts = invest?.active && unit.ids.has("investShip") ? invest.effects.filter(e => e.params.event === "SERVER_GAIN") : [];
    const ids = traitBonds(trait, unit.ids, "server");
    const key = unit.key + "/" + trait.id;
    const seen = acquisitions.get(key) ?? 0;
    const per = p.add_method === "shoplv" ? plan.shopLevel * p.multi : p.count;
    const upgrading = trait.effectType === "SERVER_ADD_BOND_UPGRADE_LAYER";
    let uses = 0;
    let permanent = 0;
    for (let i = 0; i < count; i++) {
      const layers = investLayers + (ids.includes("investShip") ? permanent : 0);
      const times = boosts.findLast(boost => boost.params.layer <= layers)?.params.count ?? 1;
      for (let j = 0; j < times; j++) {
        permanent += upgrading ? per + p.delta_count * Math.min(p.max_count, (unit.events.priorGains ?? 0) + seen + uses) : per;
        uses++;
      }
    }
    if (upgrading) acquisitions.set(key, seen + uses);
    const note = [uses > count ? "投资人将 " + count + " 次获得扩为 " + uses + " 次特质触发" : "", upgrading ? "逐次递增" : ""]
      .filter(Boolean).join(" · ");
    emit(donor, trait, ids, "获得", { receiver: unit.name, receiverKey: unit.key, uses, per, permanent, note }, false);
  }

  function prepare(unit, trait, stage, donor = unit) {
    const p = trait.params;
    const effect = trait.effectType;
    if (unit.bench && p.conditionkey === "character_target_inboard") {
      push(donor, trait, "", stage, { note: "需要位于战场" });
      return;
    }
    if (effect === "SERVER_TRIGGER_ANOTHER" || effect === "SERVER_TRIGGER_FRONT_COUNT" || effect === "SERVER_FRONT_SAME_EFFECT_PREP_FIN") {
      warnPosition(unit);
      const matched = field.filter(other => stackFront(unit, other) || (p.count === 2 && stackFront(unit, other, 2)));
      if (!matched.length) push(donor, trait, "", stage, { note: "未找到前方干员" });
      for (const other of matched) for (const copied of other.traits) {
        if (effect === "SERVER_FRONT_SAME_EFFECT_PREP_FIN") {
          if (copied.trigger === "SERVER_PREP_FIN" && copied.effectType !== effect) prepare(unit, copied, stage, donor);
        } else if (copied.trigger === "SERVER_GAIN") acquisition(other, copied, donor, 1);
      }
      return;
    }
    let ids = traitBonds(trait, unit.ids, "server");
    let per = p.count ?? p.multi ?? p.layer ?? p.multiplier;
    let uses = 1;
    let cap = p.max ?? p.max_layer ?? null;
    if (effect === "SERVER_ADD_BOND_ACTIVATED_MOST_LAYER") {
      const sum = id => totals[id].permanent + totals[id].temporary;
      const ranked = Object.values(bonds).filter(bond => bond.active && bond.stackable).sort((a, b) => sum(b.id) - sum(a.id));
      ids = ranked.slice(0, 1).map(b => b.id);
      if (ranked.length > 1 && sum(ranked[0].id) === sum(ranked[1].id))
        warnings.push("最高层数并列按赛季盟约表次序取首项");
    }
    if (effect === "SERVER_ADD_BOND_POSITION" || effect === "SERVER_ADD_BOND_POSITION_COUNT_SELL_PRICE") {
      warnPosition(unit);
      const adjacent = field.find(other => stackFront(unit, other, p.dir === "behind" ? -1 : 1));
      for (const receiver of [unit, adjacent].filter(Boolean)) {
        const sale = effect.endsWith("SELL_PRICE");
        const amount = sale ? (receiver.events.sale ?? 0) * p.multi : p.count;
        emit(donor, trait, [...receiver.ids], stage, { receiver: receiver.name, receiverKey: receiver.key, uses, per: amount, permanent: amount,
          note: sale && receiver.events.sale == null ? "未录入售价" : "" });
      }
      return;
    }
    if (effect === "SERVER_ADD_BOND_IN_HAND") {
      for (const receiver of reserve)
        emit(donor, trait, [...receiver.ids], stage, { receiver: receiver.name, receiverKey: receiver.key, uses, per, permanent: per });
      if (!reserve.length) push(donor, trait, "", stage, { note: "整备区无干员" });
      return;
    }
    if (effect === "SERVER_ADD_BOND_BOARD_EQUIP_CHAR") uses = field.filter(u => u.equipment.length).length;
    if (effect === "SERVER_ADD_BOND_BOARD_SELL_PRICE") uses = field.reduce((n, u) => n + (u.events.sale ?? 0), 0);
    if (effect === "SERVER_ADD_REFRESH_CNT_MULTIPLIER_BOND_LAYER") uses = plan.refreshes;
    if (effect === "SERVER_GAIN_BOND_LAYER_BY_REFRESH_CNT") uses = Number(plan.refreshes >= p.refresh_cnt);
    if (effect === "SERVER_ADD_BOND_ROUND_COIN_COST") { uses = Math.floor(plan.spent / p.count); per = p.layer; }
    if (effect === "SERVER_ADD_ACTIVATED_BOND_BY_ALIVE_CHAR") { uses = plan.survivors; cap = p.max_count ?? null; }
    if (p.add_method === "round_gain_char") uses = plan.obtained;
    if (p.add_method === "hand_count") uses = reserve.length;
    if (p.add_method === "same_bond_diff_lv") uses = new Set(field.filter(u => u.ids.has(ids[0])).map(u => u.tier)).size;
    if (p.add_method === "same_row") {
      warnPosition(unit);
      uses = unit.point ? field.filter(u => u.point?.[1] === unit.point[1]).length : 1;
    }
    const permanent = Math.min(cap ?? Infinity, uses * (per ?? 0));
    emit(donor, trait, ids, stage, { uses, per, baseCap: cap, cap, permanent });
  }

  const on = trigger => sources.filter(row => row.trait.trigger === trigger);
  if (plan.prep) for (const { unit, trait } of on("SERVER_PREP_START")) prepare(unit, trait, "整备开始");
  for (const { unit, trait } of on("SERVER_GAIN")) acquisition(unit, trait);
  if (plan.prep) for (const [trigger, stage] of [["SERVER_REFRESH_SHOP", "本轮刷新"], ["SERVER_PREP_FIN", "整备结束"]])
    for (const { unit, trait } of on(trigger)) prepare(unit, trait, stage);

  return () => {
    if (!plan.nextPrep) return;
    for (const { unit, trait } of on("SERVER_BATTLE_FIN")) {
      if (unit.bench) continue;
      const p = trait.params;
      if (trait.effectType.startsWith("SERVER_CONVERT_TEMP")) {
        const uses = p.bond2 ? field.filter(u => u.ids.has(p.bond2)).length : 1;
        const amount = Math.min(uses * p.count, totals[p.bond].temporary);
        emit(unit, trait, [p.bond], "战后转化", { uses, per: p.count, permanent: amount, temporary: -amount }, false);
      } else prepare(unit, trait, "战后");
    }
    for (const [id, levels] of Object.entries(totals)) if (levels.temporary > 0)
      emit({ key: "round", name: "回合结算" }, { id: "temporary-expired", text: "进入整备期清除剩余临时层数" },
        [id], "战后清除", { temporary: -levels.temporary }, false);
  };
}
