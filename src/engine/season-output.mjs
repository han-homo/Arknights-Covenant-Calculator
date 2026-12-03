import { COMBAT_FPS, EVENT, bound, modifier, secondsToFrames } from "./rules.mjs";

export const expandedOperators = new Set(["bluep", "veen", "demetr", "blaze2", "qiubai", "pepe", "mantra",
  "sbell2", "whitw2", "snhunt", "siege2", "alga", "ebnhlz", "bgsnow", "svash2"]);
export const expandedModules = new Set([
  "uniequip_002_bluep", "uniequip_002_veen", "uniequip_002_demetr", "uniequip_002_blaze2",
  "uniequip_002_qiubai", "uniequip_002_pepe", "uniequip_002_mantra", "uniequip_002_sbell2",
  "uniequip_002_whitw2", "uniequip_002_snhunt", "uniequip_002_siege2", "uniequip_002_alga",
  "uniequip_004_ebnhlz", "uniequip_003_bgsnow", "uniequip_002_svash2",
]);

export function expandedSkill(skill, buffs, strike) {
  const p = skill.params;
  switch (skill.id) {
    case "skchr_snhunt_1": return strike;
    case "skchr_snhunt_2": return { ...strike, kind: "instant", hits: p.ct, stillScale: p.atk_scale_2,
      scale: p.atk_scale_1, assumed: "特种弹独立于普通弹仓。非移动倍率按敌人状态或手动选项判定，瞬发动作帧待实测" };
    case "skchr_alga_1": return { ...strike, hits: 2 };
    case "skchr_alga_2": return { ...buffs, talentScale: p.talent_scale,
      hitStatus: { kind: "slow", prob: 1, duration: p["attack@debuff_duration"] } };
    case "skchr_demetr_1": return { ...strike, hits: 2 };
    case "skchr_demetr_2": return { ...buffs, scale: p["attack@atk_scale"], targets: p["attack@max_target"],
      growDefCap: true, changingAttack: true,
      assumed: "静态技能按各目标逐击建立减防，时间轴按单目标生命比例和减防状态更新" };
    case "skchr_demetr_3": return { ...buffs, atkRate: p["attack@demetr_s3[bonus].atk"],
      aspd: p["attack@demetr_s3[bonus].attack_speed"], changingAttack: true,
      critScale: p["attack@demetr_s3[bonus].prob_atk_scale"], critChance: p["attack@demetr_s3[bonus].prob"],
      assumed: "清算只计算持续攻击同一可接敌目标的情形。地块选择、移动再部署和致命伤害中断未纳入" };
    case "skchr_blaze2_1": return { ...buffs, duration: p.max_duration,
      tick: { every: p.interval, type: "arts", scale: p.atk_scale, hits: 1, targets: "all", nonAttack: true,
        label: skill.name + " · 灼烧", noOverlap: true, injuryRatio: p.element_multiplier },
      assumed: "以场上有可作为火焰中心的友方干员、目标持续处在其周围估算，烛煌可继续普通攻击" };
    case "skchr_blaze2_2": return { ...buffs, targets: p["attack@max_target"],
      groundBurn: { type: "arts", scale: p.atk_scale, hits: 1, targets: "all", nonAttack: true, every: 1,
        label: skill.name + " · 灼烧地段", noOverlap: true, injuryRatio: p.element_damage_scale },
      assumed: "灼烧地段仅在勾选目标持续在地段内时计入，从首次命中后开始；场地移动与自身生命流失另计" };
    case "skchr_blaze2_3": return { ...buffs, script: "ammo", stop: true, targets: "all",
      ammo: p["attack@trigger_time"], burnExtra: p["attack@atk_scale"], refillOnBurn: p.ammo_recover,
      assumed: "静态按初始弹仓、持续存活和目标可接敌计算。灼燃爆发补弹仅在时间轴触发，承伤和每秒生命流失不决定停手时点" };
    case "skchr_qiubai_2": return { ...buffs, groundOnly: true, rangedFull: true, keepsSlow: true,
      prelude: { type: "arts", nonAttack: true, targets: "all", scale: p.sword_begin_atk_scale },
      closing: { type: "physical", nonAttack: true, targets: "all", scale: p.sword_end_atk_scale, at: p.sword_end_duration },
      assumed: "承影的起手斩击按技能开启时结算，结束斩击距增益开始 4.88 秒。位移和动画停顿另计" };
    case "skchr_qiubai_3": return { ...buffs, type: "arts", targets: 3, rangedFull: true,
      onAttackAspd: p.attack_speed, aspd: 0, onAttackCap: p.max_stack_cnt, changingAttack: true,
      assumed: "静态按自身束缚概率与 逐帧攻击顺序结算，外部停顿和束缚可选，时间轴逐次判定" };
    case "skchr_pepe_1": return strike;
    case "skchr_pepe_2": return { ...buffs, repeatAspd: p.attack_speed_extra, repeatCap: p.max_stack_cnt,
      assumed: "按同一区域内的目标数估算溅射，技能攻速随开技次数提升至上限" };
    case "skchr_pepe_3": return { ...buffs, onAttackAtk: p["attack@atk"], onAttackCap: p["attack@max_stack_cnt"],
      changingAttack: true, hitStatus: { kind: "stun", duration: p["attack@stun_main"], prob: 1 },
      splashStun: p["attack@stun"], assumed: "按持续接敌的逐攻击增攻和选定目标数估算，不模拟溅射覆盖增长的地形" };
    case "skchr_mantra_1": return { ...strike, sanityRatio: p.ep_damage_ratio, sanityExtra: p.element_atk_scale };
    case "skchr_mantra_2": return { ...buffs, scale: p["attack@atk_scale"], targets: p["attack@times"],
      sideScale: p["attack@chain.atk_scale"], sanityRatio: p["attack@ep_damage_ratio"], sanityExtra: p["attack@element_atk_scale"],
      assumed: "意识联协按目标可依次跳跃计算，弹道飞行和接敌变化另计" };
    case "skchr_mantra_3": return { ...buffs, targets: p["attack@max_target"], neuro: {
      grant: p.per_active, triggers: p.max_trigger_cnt, scale: p.atk_scale, jump: p.chain_times,
      every: p.interval_projectile_trigger, cap: 2 },
      assumed: "开技与配置的队友联动次数按同一开技窗口输入；麻痹消耗和目标更替由时间轴演算" };
    case "skchr_sbell2_1": return { ...strike, kind: "instant", targets: "all",
      hitStatus: { kind: "cold", prob: 1, duration: p.cold },
      assumed: "按范围内单次法伤与寒冷结算，推动位移和积雪扩散另计" };
    case "skchr_sbell2_2": return { ...buffs, kind: "permanent", attack: true, targets: "all", scale: p["attack@atk_scale_s2"],
      assumed: "永久持续窗口只计算本人群体攻击，站在积雪上或离开积雪产生的效果另计" };
    case "skchr_sbell2_3": return { ...buffs, attack: true, targets: "all",
      scale: p["attack@atk_scale_s3"], resistancePen: p.magic_resist_penetrate_fixed,
      assumed: "群山俯首计算本人群攻，诱导寻路与敌人经过积雪的地形触发另计" };
    case "skchr_whitw2_1": return { ...strike,
      assumed: "持续接敌时浮游单元取同目标叠层，脱手与回收时机未模拟" };
    case "skchr_whitw2_2": return { ...buffs, extraDrones: p["attack@cnt"], changingAttack: true,
      assumed: "浮游单元按即时锁定且同目标叠层模拟，真实飞行与目标切换另计" };
    case "skchr_whitw2_3": return { ...buffs, extraDrones: p["attack@cnt"], changingAttack: true,
      tick: { every: 1, scale: p["attack@magic_atk_scale"], type: "arts", hits: 1, targets: "all", nonAttack: true,
        label: "终幕·浩劫 · 光环", noOverlap: true },
      scatter: p["attack@times"],
      assumed: "按浮游单元散开后立即接敌、目标处于光环内估算。全场飞行、分布和重新锁定延迟另计" };
    case "skchr_siege2_1": return { ...strike, scale: 1,
      opening: { scale: p.atk_scale, targets: "all", type: "true", hits: 1, nonAttack: true, groundOnly: true } };
    case "skchr_siege2_2": return { ...buffs, kind: "permanent", targets: p["attack@max_target"],
      conditionalSp: p.sp_recovery_per_sec, nearbyThreshold: p.buff_stack_cnt };
    case "skchr_siege2_3": return { ...buffs, type: "true", targets: p["attack@max_target"], lion: true,
      assumed: "维娜按范围内持续接敌计算，阻挡扩展范围由目标配置体现。黄金盟誓仅在指定可接敌时加计" };
    case "skchr_ebnhlz_1": return { ...buffs, intervalFlat: 0, intervalScale: p.base_attack_time, scale: p["attack@atk_scale"] };
    case "skchr_ebnhlz_2": return { ...strike, kind: "instant", groundOnly: true, targets: "all", trap: true,
      assumed: "旧日残影按填入的实际引爆数估算。施法和引爆分离，未核实连贯的爆发窗口帧数" };
    case "skchr_ebnhlz_3": return { ...buffs, eliteOnly: true, storedScale: p.talent_scale_multiplier,
      assumed: "寂静之声只攻击精英或领袖。非精英输入用于显示该条件下的零命中" };
    case "skchr_veen_1": return { ...buffs, mystic: true,
      assumed: "按战争技艺受影响目标跳过索敌，逐帧结算普通能量与转置能量" };
    case "skchr_veen_2": return { ...buffs, mystic: true,
      onAttackAtk: p["attack@veen_s_2_buff[stack].atk"], onAttackAspd: p["attack@veen_s_2_buff[stack].attack_speed"],
      onAttackCap: p["attack@veen_s_2_buff[stack].max_stack_cnt"],
      assumed: "按每次命中动作和存能发射枚数叠加攻速、攻击力。实际接敌与弹道飞行另计" };
    case "skchr_veen_3": return { ...buffs, kind: "stockAmmo", ammo: p["attack@trigger_time"],
      bounceScale: p["attack@bounce_atk_scale"], merge: p.merge_hit_cnt,
      assumed: "持续接敌下逐动作模拟存能、转置与弹药。弹射可回跳同一目标，实际站位与转向另计" };
    case "skchr_bgsnow_1": return { ...buffs, kind: "permanent", critChance: p.prob, critScale: p.atk_scale };
    case "skchr_bgsnow_2": return { ...strike, kind: "instant", hits: 3, writer: true, writerCycle: p.respawn_time,
      assumed: "点题逐段计算，后两段为持续伤害。自身技能动作帧可实测填写，打字机仅在指定可接敌时计入" };
    case "skchr_bgsnow_3": return { ...buffs, scale: p.atk_scale, nearScale: p["bgsnow_s_3[atk_up].atk_scale"], writer: true,
      assumed: "按敌人是否位于正前方三格分别取倍率。打字机使用独立机体攻击间隔" };
    case "skchr_svash2_2": return { ...strike, kind: "instant", targets: p.max_target, airborneAttack: true,
      hitStatus: { kind: "cold", prob: 1, duration: p.cold },
      assumed: "此处计算本人开技范围伤害，队友部署复制和费用变动另计" };
    case "skchr_svash2_3": return { ...buffs, changingAttack: true, targets: "all", airborneAttack: true, scale: p.bird_atk_scale,
      birdFrail: p.damage_scale - 1, fragileTime: p["weak[limit]"],
      assumed: "丹增使用本人的攻速与攻击力。输入目标数取弹道交集，费用交换与队友协同伤害另计" };
    default: return null;
  }
}

export function outputEffects(ctx, fx, model, modify) {
  const { code } = ctx.profile;
  if (!expandedOperators.has(code)) return;
  const p = ctx.talents[0]?.params ?? {};
  const q = ctx.talents[1]?.params ?? {};
  const m = ctx.moduleBase;
  const a = ctx.assumptions;
  const talent = (key, stage, value, slot = 0) => modify(key, stage, value, ctx.talents[slot]?.name ?? "特性", ctx.op.source);
  const module = (key, stage, value) => modify(key, stage, value, ctx.armor?.name, ctx.armor?.source);
  const proc = (label, type, scale, extra = {}) => fx.procs.push({ event: EVENT.HIT, label, type, scale, derived: true, ...extra });
  const injury = (name, injuryKind, damageRatio) => {
    if (damageRatio > 0) fx.procs.push({ event: EVENT.DAMAGE, label: name,
      type: "injury", damageRatio, injuryKind, ifType: "arts", derived: true });
  };
  const elementKind = ctx.enemy.elementKind;
  const elemental = ctx.enemy.elementActive || ctx.enemy.status === "element" || ctx.enemy.status === "burn";
  const hpRatio = ctx.enemy.remainingHp != null && ctx.enemy.hp > 0 && a.finiteHp ?
    ctx.enemy.remainingHp / ctx.enemy.hp : a.targetHpRatio;
  if (["blaze2", "mantra"].includes(code) && elemental && m.damage_scale) fx.damageMods.push({
    value: m.damage_scale, label: ctx.armor.name, url: ctx.armor.source,
  });
  if (model.critChance) fx.crit.push({ prob: model.critChance, scale: model.critScale, label: ctx.source.name });
  switch (code) {
    case "snhunt":
      if (!model.stillScale) fx.atkMultiplier *= ctx.state.branchParams.atk_scale;
      else if (a.stillTarget || ["frozen", "stun", "bind"].includes(ctx.enemy.status)) model.scale = model.stillScale;
      fx.hunter = { limit: ctx.state.branchParams?.value, extra: m.extra_add ?? 0, interval: ctx.panel.interval };
      if (ctx.skillActive && p.atk_scale) model.opening = { hits: 1, targets: 1, scale: p.atk_scale, type: "physical", nonAttack: true,
        hitStatus: { kind: "cold", duration: p.cold, prob: 1 }, label: "裂云一击" };
      break;
    case "alga": {
      const rate = (p["alga[atk_up].atk"] ?? 0) +
        (ctx.enemy.elite || ctx.enemy.boss ? p["alga[check_enemy].atk"] ?? 0 : 0);
      talent("atk", "rate", rate * (model.talentScale ?? 1));
      if (a.blocked === 0 || ctx.enemy.distance > 1) fx.atkMultiplier *= m.atk_scale ?? ctx.state.branchParams.atk_scale;
      break;
    }
    case "demetr": {
      if (a.actorHpRatio > (m.hp_ratio ?? 1)) module("aspd", "add", m.attack_speed);
      const lower = p.max_hp_ratio;
      if (lower != null) {
        fx.defStack = { per: p["attack@def"], cap: p[model.growDefCap ? "attack@s2_limited_stack_cnt" : "attack@limited_stack_cnt"],
          duration: p["attack@def_dec_duration"] };
        const count = Math.min(fx.defStack.cap, ctx.rt.defStackCount ?? 1);
        fx.defMods.push(modifier("def", "scale", 1 + fx.defStack.per * count, "家族手段", ctx.op.source));
        const growth = bound((p.min_hp_ratio - hpRatio) / (p.min_hp_ratio - lower), 0, 1);
        if (growth) fx.damageMods.push({ value: 1 + growth * p.max_add_on_scale, label: "家族手段", url: ctx.op.source });
      }
      break;
    }
    case "qiubai": {
      const controlled = model.keepsSlow || ctx.enemy.slowed || ctx.enemy.bound || ["slow", "bind"].includes(ctx.enemy.status);
      if (ctx.rt.theory && p.atk_scale) fx.procs.push({ event: EVENT.DAMAGE, label: "入隙", type: "arts",
        scale: p.atk_scale, derived: true, prob: controlled ? 1 : q.prob ?? 0 });
      if (q.prob) fx.onAttackStatus.push({ kind: "bind", prob: q.prob, duration: q.duration });
      if (m.atk_scale_m) proc(ctx.armor.name, "arts", m.atk_scale_m);
      break;
    }
    case "pepe": {
      talent("atk", "rate", q.atk, 1);
      fx.killSpOnEnd = { perKill: p.sp, cap: p.max_sp };
      const factor = ctx.enemy.targets >= (m.cnt ?? Infinity) ? m.atk_scale_e : 1;
      fx.atkMultiplier *= factor;
      if (ctx.enemy.targets > 1) proc("撼地者 · 溅射", "physical", 0.5 * factor, { spread: true,
        status: model.splashStun ? { kind: "stun", duration: model.splashStun, prob: 1 } : null });
      break;
    }
    case "sbell2":
      if (!ctx.skillActive) {
        talent("def", "rate", ctx.state.branchParams.def);
        talent("res", "add", ctx.state.branchParams.magic_resistance);
      }
      if (model.resistancePen) fx.pen.res += model.resistancePen;
      if (m.max_valid_stack_cnt) fx.damageMods.push({
        value: 1 + m.damage_scale * Math.min(ctx.enemy.targets, m.max_valid_stack_cnt),
        label: ctx.armor.name, url: ctx.armor.source,
      });
      break;
    case "siege2": {
      const nearby = a.nearbyAllies + Number(model.lion && a.seasonToken && !ctx.enemy.airborne);
      talent("atk", "rate", nearby * (p.atk ?? 0));
      if (!a.blocked) module("aspd", "add", m.attack_speed);
      if (ctx.source?.id === "skchr_siege2_2" && a.nearbyAllies >= ctx.skill.nearbyThreshold)
        modify("sp", "add", ctx.skill.conditionalSp, ctx.source.name, ctx.op.source);
      break;
    }
    case "ebnhlz":
      if (ctx.enemy.targets === 1 && q.atk_scale && !model.trap) proc("倚音", "arts", q.atk_scale);
      if (m.ep_damage_ratio) injury(ctx.armor.name, "dark", m.ep_damage_ratio);
      if (q.element_atk_scale && elementKind === "dark" && !model.trap) proc("倚音 · 凋亡附伤", "element", q.element_atk_scale);
      break;
    case "veen": {
      const stock = ctx.rt.energy ?? 0;
      if (stock >= 3) talent("atk", "rate", p.atk);
      else talent("aspd", "add", p.attack_speed);
      if (stock > 0) module("aspd", "add", m.attack_speed);
      break;
    }
    case "blaze2":
      if (model.groundBurn && a.blazeTerrain && !ctx.enemy.airborne) model.tick = model.groundBurn;
      if (model.burnExtra && elementKind === "burn") proc("众恶的焚场 · 灼燃附伤", "element", model.burnExtra, { beforeHit: true });
      if (ctx.rt.blazeUntil > ctx.time) module("atk", "rate", m.atk);
      break;
    case "mantra":
      injury(ctx.source?.name, "sanity", model.sanityRatio);
      if (model.sanityExtra && elementKind === "sanity") proc("神经爆发 · 附伤", "element", model.sanityExtra);
      break;
    case "bgsnow":
      if (model.nearScale && a.closeLine) model.scale = model.nearScale;
      break;
    case "svash2": {
      fx.initialSp += p.sp ?? 0;
      if (p.atk) talent("atk", "rate", p.atk);
      const hasFrail = ctx.rt.birdFrailUntil > ctx.time;
      if (hasFrail) fx.frail = Math.max(fx.frail, ctx.skill.birdFrail);
      break;
    }
    case "whitw2": {
      const base = m.init_atk_scale != null ? m : ctx.state.branchParams;
      if (!base) break;
      const elapsed = ctx.time - a.deployAt;
      const level = p.interval > 0 ? Math.floor(elapsed / p.interval) : 0;
      const stacks = ctx.rt.droneStacks ?? (ctx.rt.theory && (!ctx.skillActive || model.kind === "strike") ? base.max_stack_cnt : 0);
      const cap = base.max_atk_scale * (level >= 1 ? p.scale : 1);
      fx.atkMultiplier *= level >= 1 && stacks >= base.max_stack_cnt ? cap :
        Math.min(cap, base.init_atk_scale + base.delta_atk_scale * stacks);
      model.droneUnits = (model.drones || (1 + (model.extraDrones ?? 0))) + Number(level >= 3);
      model.targets = model.droneUnits;
      if (ctx.rt.casts >= 1) talent("aspd", "add", q.attack_speed, 1);
      fx.initialSp += q.sp ?? 0;
      break;
    }
    default: break;
  }
}

export function trapImpact(ctx, energy) {
  return { hits: Math.min(ctx.assumptions.trapHits, energy + 1), nonAttack: true,
    derived: true, noSource: true, label: "旧日残影", source: "旧日残影", origin: "summon" };
}

export function summonOutput(ctx, model) {
  const id = model.lion ? "token_10040_siege2_vlion" : model.writer ? "token_10026_bgsnow_subbow" : null;
  const unit = id ? ctx.db.tokens?.[id] : null;
  const stats = unit?.output?.panels?.[ctx.state.phase];
  if (!ctx.assumptions.seasonToken || !stats || model.lion && ctx.enemy.airborne) return null;
  const [first, last] = stats;
  const fraction = bound((ctx.state.actualLevel - first.level) / Math.max(1, last.level - first.level), 0, 1);
  const atk = Math.floor(first.atk + (last.atk - first.atk) * fraction + 0.5) + (ctx.modulePhase?.tokenStats?.[id]?.atk ?? 0);
  const tokenSkill = unit.output.skills?.[ctx.source.index]?.[ctx.source.level - 1];
  if (!model.lion && !tokenSkill) return null;
  const p = tokenSkill?.params ?? {};
  const life = model.lion ? model.duration : model.writerCycle ? unit.output.life : tokenSkill.duration;
  const rank = ctx.config.potential ?? 0;
  const native = unit.output.defDebuffs?.filter(row => row.potential <= rank).at(-1);
  const upgrade = ctx.modulePhase?.effects.filter(row => row.potential <= rank && row.params["bgsnow_token[def_down]_1.def"]).at(-1);
  const debuff = (upgrade ?? native)?.params;
  return { name: unit.name, type: model.lion ? "true" : "physical", atk,
    interval: first.interval + (p.base_attack_time ?? 0), aspd: first.aspd,
    life, deploymentLife: unit.output.life, normalInterval: first.interval, hits: model.writerCycle ? 3 : 0, debuff: debuff ? {
      rate: 1 + debuff[ctx.assumptions.writerAdjacent ? "bgsnow_token[def_down]_2.def" : "bgsnow_token[def_down]_1.def"],
      duration: debuff.duration,
    } : null, scale: p["attack@atk_scale"] ?? p.atk_scale ?? 1,
    redeploy: model.writerCycle ? first.respawn * model.writerCycle : first.respawn };
}

export function timingSlots(duration, every, start, fps = COMBAT_FPS) {
  const end = secondsToFrames(duration, fps);
  const first = secondsToFrames(start, fps);
  const period = Math.max(1, secondsToFrames(every, fps));
  return Array.from({ length: first < end ? Math.ceil((end - first) / period) : 0 }, (_, i) => (first + i * period) / fps);
}
