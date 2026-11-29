import { bound, EVENT, modifier } from "./rules.mjs";

export const additionalOperators = new Set([
  "aosta", "aglina", "dusk", "fartth", "gnosis", "helage", "heyak", "hodrer", "irene", "ju",
  "nearl2", "slbell", "utage", "vulpis", "vvana",
]);

export const additionalModules = new Set(Array.from(additionalOperators, id => "uniequip_002_" + id));

export function additionalSkill(skill, buffs, strike) {
  const p = skill.params;
  switch (skill.id) {
    case "skchr_aosta_2": return { ...buffs, intervalFlat: 0, intervalRate: p.base_attack_time, bleedScale: p.talent_scale,
      hitStatus: { kind: "bind", duration: p["attack@frozen_duration"], prob: 1 },
      assumed: "未被阻挡时结算尖钉流血，正前方一排由独立选项指定" };
    case "skchr_aglina_1": return buffs;
    case "skchr_aglina_2": return { ...buffs, attack: true, intervalFlat: 0, intervalScale: p.base_attack_time, scale: p.damage_scale };
    case "skchr_aglina_3": return { ...buffs, attack: true, targets: p["attack@max_target"] };
    case "skchr_dusk_1": return { ...strike, targets: "all", assumed: "仅计本人输出，小自在造成的击倒可用战前层数指定" };
    case "skchr_dusk_2": return { ...buffs, targets: "all", belowHp: p.hp_ratio, belowHpDamage: p.damage_scale,
      assumed: "仅计本人群攻与低血增伤，小自在的攻击和击倒另计" };
    case "skchr_fartth_2": return { ...buffs, assumed: "按敌人持续在技能可攻击位置计算，普通范围外需要队友阻挡" };
    case "skchr_fartth_3": return { ...buffs, farDamage: p.damage_scale,
      assumed: "按目标在技能射线内计算，超出普通射程的增伤由战斗参数指定" };
    case "skchr_gnosis_2": return { ...strike, kind: "instant", targets: "all", coldPulse: p.cold, canOvercharge: true,
      assumed: "可选等待双倍技力。瞬发动作帧待实测，寒冷和冻结各取对应脆弱" };
    case "skchr_helage_1": return { ...strike, hits: 2 };
    case "skchr_helage_2": return { ...buffs, hits: 2,
      assumed: "按持续接敌及填写的自身生命比例计算攻速，闪避和治疗另计" };
    case "skchr_helage_3": return { ...buffs, targets: p["attack@max_target"] };
    case "skchr_heyak_1": return { ...strike, hitStatus: { kind: "levitate", duration: p.levitate, prob: 1 } };
    case "skchr_heyak_2": return { ...buffs, hits: 9, scale: p["attack@atk_scale"],
      hitStatus: { kind: "levitate", duration: p["attack@levitate"], prob: p["attack@prob"], perHit: true },
      assumed: "九连发逐段减伤，按九发集中在同一个目标估算。段间隔和敌人重量用于时间轴浮空" };
    case "skchr_heyak_3": return { ...buffs, scale: p["attack@min_atk_scale"], firstTargetScale: p["attack@max_atk_scale"],
      hitStatus: { kind: "levitate", duration: p["attack@levitate"], prob: 1 },
      assumed: "按首目标在龙卷近端吃满倍率估算，弹道距离和路径另计" };
    case "skchr_hodrer_1": return strike;
    case "skchr_hodrer_2": return { ...buffs, kind: "permanent", block: p.block_cnt,
      hitStatus: { kind: "stun", duration: p["attack@stun"], prob: 1 } };
    case "skchr_hodrer_3": return { ...buffs, markedDamage: p["attack@damage"],
      hitStatus: { kind: "stun", duration: p["attack@stun"], prob: p["attack@buff_prob"] },
      assumed: "按自身持续存活计算。静态按当次晕眩概率，时间轴追踪控制和独立真伤标记" };
    case "skchr_irene_2": return { ...strike, kind: "instant", hits: 1, targets: p.max_target,
      hitStatus: { kind: "levitate", duration: p.levitate, prob: 1, maxWeight: p.value },
      assumed: "按所填重量判定浮空，瞬发动作帧待实测" };
    case "skchr_irene_3": {
      const initial = { at: 0, type: "physical", scale: p.atk_scale, hits: 1, targets: "all", nonAttack: true, groundOnly: true,
        hitStatus: { kind: "levitate", duration: p.levitate, prob: 1 }, label: skill.name + " · 起手" };
      const bombardment = Array.from({ length: p.multi_times }, (_, i) => ({ at: (i + 1) * p.multi_hit_interval,
        type: "physical", scale: p.multi_atk_scale, hits: 1, targets: "all", nonAttack: true, label: skill.name + " · 轰击" }));
      return { ...buffs, kind: "sequence", duration: p.multi_times * p.multi_hit_interval, airborneAttack: true,
        sequence: [initial, ...bombardment],
        assumed: "爆炸按同一溅射区估算。轰击间隔来自技能表，起手动画可用开技延迟表示，浮空取所填重量" };
    }
    case "skchr_ju_1": return { ...strike, scale: p.atk_scale_s1 };
    case "skchr_ju_2": return { ...buffs, targets: p["attack@max_target_s2"], thresholdHit: { ratio: p.hp_ratio, scale: p.atk_scale_s2_extra },
      assumed: "低血追击每个目标一次，多个目标的短间隔按同帧估算，重伤与队友收割另计" };
    case "skchr_nearl2_1": return { ...buffs, kind: "permanent" };
    case "skchr_nearl2_3": return { ...buffs, sun: true, sunScale: p.value, sunStun: p.value2,
      assumed: "阻挡条件决定普攻是否转真伤。耀阳可选入场真伤，部署天赋和地块另计" };
    case "skchr_slbell_1": return { ...buffs, aspd: 0, targets: p["attack@max_target"] };
    case "skchr_slbell_2": return { ...buffs, defRate: 0, enemyDefScale: 1 + p.def, enemyResScale: 1 + p.magic_resistance };
    case "skchr_utage_2": return { ...buffs, kind: "passive", type: "arts", duration: p.duration, currentHpScale: p.hp_ratio,
      assumed: "按部署扣血后的生命比例取坚忍，自疗导致的攻速变化和再次部署另计" };
    case "skchr_vulpis_2": return { ...strike, kind: "instant", type: "arts", targets: p.max_target, hits: 1,
      hitStatus: { kind: "slow", duration: p.sluggish, prob: 1 }, assumed: "按一次范围法伤，瞬发动作帧待实测" };
    case "skchr_vulpis_3": return { ...buffs, aspd: 0, decayingAspd: p.attack_speed, targets: "blocked",
      hitStatus: { kind: "stun", duration: p["attack@stun"], prob: 1 }, changingAttack: true,
      assumed: "逐击更新攻速。追凶按各目标首次受伤后的窗口结算，范围取所填目标数" };
    case "skchr_vvana_1": return { ...strike, hits: 2, canOvercharge: true };
    case "skchr_vvana_3": return { ...buffs, hits: 2, resFlat: p.magic_resistance, second: { hits: 3, duration: p.enhance_duration } };
    default: return null;
  }
}

export function targetHealthRatio(ctx) {
  return ctx.assumptions.finiteHp && ctx.enemy.hp > 0 && ctx.enemy.remainingHp != null ?
    ctx.enemy.remainingHp / ctx.enemy.hp : ctx.assumptions.targetHpRatio;
}

export function levitationDuration(enemy, status, lighter = false) {
  if (enemy.airborne || enemy.levitateImmune || enemy.weight == null) return 0;
  const weight = enemy.weight - Number(lighter);
  if (status.maxWeight != null && weight > status.maxWeight) return 0;
  return status.duration * (weight > 3 ? 0.5 : 1);
}

export function additionalEffects(ctx, fx, model, mod) {
  const code = ctx.profile.code;
  if (!additionalOperators.has(code)) return;
  const p = ctx.talents[0]?.params ?? {};
  const q = ctx.talents[1]?.params ?? {};
  const m = additionalModules.has(ctx.armor?.id) ? ctx.moduleBase : {};
  const a = ctx.assumptions;
  const hpRatio = targetHealthRatio(ctx);
  const fromTalent = (key, stage, value, index = 0) =>
    mod(key, stage, value, ctx.talents[index]?.name ?? "天赋", ctx.op.source);
  const fromModule = (key, stage, value) => mod(key, stage, value, ctx.armor?.name, ctx.armor?.source);
  const damage = (value, label, url) => {
    if (value && value !== 1) fx.damageMods.push({ value, label, url });
  };
  if (model.belowHpDamage && hpRatio < model.belowHp) damage(model.belowHpDamage, ctx.source.name, ctx.op.source);
  if (model.farDamage && a.farLine) damage(model.farDamage, ctx.source.name, ctx.op.source);
  if (model.decayingAspd) {
    const elapsed = ctx.time - ctx.rt.castAt;
    mod("aspd", "add", model.decayingAspd * bound(1 - elapsed / model.duration, 0, 1), ctx.source.name, ctx.op.source);
  }
  if (ctx.skill.canOvercharge && a.chargedSkill) {
    if (code === "vvana" && ctx.skillActive) model.hits = 3;
    fx.chargeRequired = 2;
  }
  switch (code) {
    case "aosta":
      if (a.frontRow) fx.atkMultiplier *= m.atk_scale ?? ctx.state.branchParams?.atk_scale ?? 1;
      if (!a.blocked && p.atk_scale) fx.dots.push({ key: "aosta", label: "尖钉", every: 1, duration: p.duration,
        scale: p.atk_scale * (model.bleedScale ?? 1), cap: 1, keepSnapshot: true });
      break;
    case "aglina": fromTalent("aspd", "add", p.attack_speed); break;
    case "dusk":
      fromTalent("atk", "rate", p.atk * Math.min(p.max_stack_cnt, (ctx.rt.kills ?? 0) + a.priorDefeats));
      break;
    case "fartth": {
      const sinceDamage = ctx.time - (ctx.rt.lastDamageAt ?? a.deployAt);
      if (sinceDamage >= p.delay && !(ctx.rt.theory && a.damageTaken)) {
        fromTalent("atk", "rate", p.atk);
        fromTalent("aspd", "add", p.attack_speed);
      }
      if (m.damage_scale && ctx.enemy.distance >= m.min_dist) damage(
        1 + m.damage_scale * bound((ctx.enemy.distance - m.min_dist) / (m.max_dist - m.min_dist), 0, 1), ctx.armor.name, ctx.armor.source);
      break;
    }
    case "helage": case "utage": {
      const health = a.actorHpRatio * (model.currentHpScale ?? 1);
      fromTalent("aspd", "add", p.min_attack_speed * bound((1 - health) / (1 - p.min_hp_ratio), 0, 1));
      if (code === "utage" && health < m.hp_ratio) {
        fromModule("atk", "rate", m.atk);
        fromModule("def", "rate", m.def);
      }
      break;
    }
    case "heyak":
      fx.pen.res += m.magic_resist_penetrate_fixed ?? 0;
      fx.airbornePower = p.atk_scale;
      break;
    case "hodrer": if (p.atk_scale_2) fx.controlledPower = {
      normal: p.atk_scale_2, controlled: p.atk_scale, chance: model.hitStatus?.prob ?? 0,
    }; break;
    case "irene":
      fromTalent("aspd", "add", q.attack_speed * (a.seabornEnemy ? 2 : 1), 1);
      fromTalent("atk", "rate", q.atk * (a.seabornEnemy ? 2 : 1), 1);
      fx.pen.def += m.def_penetrate_fixed ?? 0;
      if (p.def_penetrate) fx.airbornePen = { prob: p.prob, amount: p.def_penetrate };
      break;
    case "ju": {
      const heavy = additionalModules.has(ctx.armor?.id) && ctx.modulePhase?.effects.find(
        effect => effect.params.atk_scale && Number.isFinite(effect.params.value));
      if (heavy && ctx.enemy.weight != null && ctx.enemy.weight >= heavy.params.value) fx.atkMultiplier *= heavy.params.atk_scale;
      if (p.damage_scale && hpRatio < p.hp_ratio) damage(p.damage_scale, ctx.talents[0].name, ctx.armor.source);
      break;
    }
    case "nearl2":
      fx.pen.defRate += q.def_penetrate ?? 0;
      if (a.blocked > 0 || (model.sun && a.seasonToken)) {
        fx.atkMultiplier *= m.atk_scale ?? 1;
        if (model.sun) model.type = "true";
      }
      if (model.sun && a.seasonToken && !ctx.enemy.airborne) model.opening = {
        type: "true", scale: model.sunScale, hits: 1, targets: "all", nonAttack: true, groundOnly: true,
        hitStatus: { kind: "stun", duration: model.sunStun, prob: 1 }, label: "耀阳 · 入场",
      };
      break;
    case "slbell":
      model.targets ??= q["attack@max_target"];
      if (p.damage_scale && hpRatio < p.hp_ratio) fx.frail = Math.max(fx.frail, p.damage_scale - 1);
      if (model.enemyDefScale) fx.defMods.push(modifier("def", "scale", model.enemyDefScale, ctx.source.name, ctx.op.source));
      if (model.enemyResScale) fx.resMods.push(modifier("res", "scale", model.enemyResScale, ctx.source.name, ctx.op.source));
      if (q.prob && q.cold) fx.onAttackStatus.push({ kind: "cold", duration: q.cold, prob: q.prob });
      break;
    case "vulpis":
      if (a.blocked) { fromModule("atk", "rate", m.atk); fromModule("def", "rate", m.def); }
      if (p.atk_scale && ctx.time > ctx.rt.firstHitAt && ctx.time - ctx.rt.firstHitAt <= p.interval)
        fx.procs.push({ event: EVENT.DAMAGE, type: "arts", label: "追凶", scale: p.atk_scale, derived: true, noCrit: true });
      break;
    case "vvana": {
      const multiplier = ctx.enemy.elite || ctx.enemy.boss ? p.super_scale : 1;
      if (p.damage_scale_m) fx.typeScales.arts = (fx.typeScales.arts ?? 1) * (1 + p.damage_scale_m * multiplier);
      if (m.ep_damage_ratio && ctx.enemy.elementKind === "burn") fx.procs.push({ event: EVENT.HIT, label: ctx.armor.name,
        type: "element", scale: m.ep_damage_ratio, derived: true, noCrit: true });
      if (p.ep_damage_ratio_m) fx.procs.push({ event: EVENT.DAMAGE, label: ctx.talents[0].name,
        type: "injury", damageRatio: p.ep_damage_ratio_m * multiplier, injuryKind: "burn", ifType: "arts", derived: true });
      break;
    }
    default: break;
  }
}
