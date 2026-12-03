import { EPSILON, EVENT, frameTime, modifier, secondsToFrames } from "./rules.mjs";

export const priorityModules = new Set([
  "uniequip_002_acrbot", "uniequip_002_amgoat", "uniequip_003_amgoat",
  "uniequip_002_archet", "uniequip_003_archet", "uniequip_002_mlynar",
  "uniequip_002_logos", "uniequip_003_logos", "uniequip_002_wisdel", "uniequip_002_chen3",
]);

export function prioritySkill(skill, buffs, strike, fps) {
  const p = skill.params;
  switch (skill.id) {
    case "skchr_acrbot_1": return { ...buffs,
      assumed: "只统计对敌攻击，采用持续存活条件，友伤和自身倒地后的爆炸另计" };
    case "skchr_logos_1": return { ...buffs, kind: "permanent", executeScale: p["attack@kill_atk_scale"],
      assumed: "殁亡的静态值取持续攻击；处决与转伤仅在开启有限血量的时间轴中估算" };
    case "skchr_logos_2": return { ...buffs, stop: true, script: "channel",
      fixedFrames: secondsToFrames(p["attack@cooldown"], fps), resFlat: p.magic_resistance,
      pulseBase: p["attack@atk_scale_base"], pulseStep: p["attack@atk_scale_delta"],
      pulseCap: p["attack@max_stack_cnt"],
      assumed: "提喻按锁定后每 0.5 秒命中，同一目标叠层；时间轴击倒换锁，未模拟控制打断" };
    case "skchr_archet_1": return { ...strike, targets: p.max_target, sideScale: p.atk_scale_2 };
    case "skchr_archet_2": return { ...strike, kind: "instant", hits: p.times, targets: p.times,
      cascade: true, hitEvery: 0.15, impactWindow: frameTime((p.times - 1) * 0.15, fps),
      assumed: "箭矢·追猎按目标相邻且均可弹射估算，技能 DPS 为首末段命中间的爆发速率" };
    case "skchr_archet_3": return { ...buffs, hits: p["attack@times"], targets: p["attack@max_target"] };
    case "skchr_mlynar_2": return { ...buffs, attack: true, hits: 2, scale: p["attack@atk_scale"],
      liberatorRetain: true };
    case "skchr_wisdel_1": return { ...strike, shockScale: p.append_atk_scale, extraShocks: 2 };
    case "skchr_wisdel_2": return { ...buffs, targets: "all", grenades: 3, overloadScale: p["attack@atk_scale_ol"] };
    case "skchr_wisdel_3": return { ...buffs, stop: true, script: "ammo", targets: "all",
      airborneAttack: true, scale: p["attack@atk_scale_3"], ammo: p["attack@trigger_time"],
      shadowProb: p["attack@prob"], summons: p.max_cnt, summonSp: p.sp,
      assumed: "爆裂黎明自首发到第六发按攻击间隔排程，默认首发无额外起手延迟" };
    case "skchr_oxi_2": return { ...buffs, kind: "reactive", stop: true, atkRate: 0, defRate: 0,
      duration: p.skill_duration, counterScale: p.retaliate_atk_scale,
      stackAtk: p.atk, stackDef: p.def, stackCap: p.max_stack_cnt, stackTime: p.stack_duration,
      assumed: "阂断骤雪按受击间隔估算反击。静态计入单层增攻，重叠层数由时间轴处理" };
    case "skchr_oxi_3": return { ...buffs, stop: true, script: "waves", targets: "all", airborneAttack: true,
      fixedFrames: secondsToFrames(p.normal_interval, fps), overloadFrames: secondsToFrames(p.overload_interval, fps),
      scale: p.heatwave_atk_scale, repeatScale: p.same_wave_repeat_damage_scale,
      assumed: "日冕重烈按两阶段固定发射间隔、每波设定命中数估算，省略场地寻路和飞行时间" };
    case "skchr_chen3_1": return { ...buffs, hits: 2 };
    case "skchr_chen3_2": return { ...buffs, script: "slashes", slashCount: 10, slashEvery: 0.4,
      slashScale: p.atk_scale, atkRate: p["chen3_s2[respawn_buff].atk"],
      assumed: "斩击后按返回原位并持续接敌估算，保留 6 秒增攻，移动再部署的额外触发未计" };
    case "skchr_chen3_3": return { ...buffs, hits: 3, scale: p["attack@atk_scale"], targets: p["attack@max_target"],
      opening: { hits: 1, targets: "all", type: "arts", label: skill.name + " · 剑气", scale: p.projectile_min_atk_scale,
        currentHpRatio: p.hp_ratio, precomputed: true, nonAttack: true },
      assumed: "剑气按每个目标命中一次估算，使用普通当前血量；目标未设置血量时取攻击倍率下限" };
    default: return null;
  }
}

export function priorityDuration(frame) {
  const { model, interval, assumption } = frame;
  if (model.script === "ammo") return frameTime(assumption.firstAttack, assumption.fps) + (model.ammo - 1) * interval;
  if (model.script === "slashes") return frameTime(model.duration + model.slashCount * model.slashEvery, assumption.fps);
  return model.duration;
}

export function priorityImpacts(frame) {
  const { model, interval, assumption, source } = frame;
  switch (model.script) {
    case "channel": return Array.from({ length: Math.floor(secondsToFrames(model.duration, assumption.fps) / model.fixedFrames) }, (_, i) => ({
      at: (i + 1) * model.fixedFrames / assumption.fps, hits: 1, scale: channelScale(model, i),
      label: source.name,
    }));
    case "ammo": return Array.from({ length: model.ammo }, (_, i) => ({
      at: frameTime(assumption.firstAttack, assumption.fps) + i * interval, hits: model.hits ?? 1, label: source.name,
    }));
    case "waves": {
      const half = secondsToFrames(model.duration / 2, assumption.fps);
      const first = Math.floor(half / model.fixedFrames);
      const second = Math.floor(half / model.overloadFrames);
      return Array.from({ length: first + second }, (_, i) => ({
        at: (i < first ? (i + 1) * model.fixedFrames : half + (i - first + 1) * model.overloadFrames) / assumption.fps,
        hits: assumption.waveHits, scale: model.scale, repeatScale: model.repeatScale,
        precomputed: true, burnWave: true, type: "arts", label: source.name, nonAttack: true,
      }));
    }
    case "slashes": return Array.from({ length: model.slashCount }, (_, i) => ({
      at: (i + 1) * model.slashEvery, hits: 1, type: "arts", slash: true, scale: model.slashScale,
      label: source.name + " · 斩击",
    }));
    default: return [];
  }
}

export function wisdelShadow(ctx) {
  const unit = ctx.db.tokens?.token_10035_wisdel_wward;
  const data = unit?.offenseData;
  const attackFrames = data?.attackFrames[ctx.state.phase];
  if (ctx.profile.code !== "wisdel" || ctx.enemy.airborne || !ctx.assumptions.wisdelSummons || !attackFrames) return null;
  const [low, high] = attackFrames;
  const atk = Math.round(low.atk + (high.atk - low.atk) * (ctx.state.actualLevel - low.level) / (high.level - low.level));
  return { name: unit.name, url: unit.source, atk, cost: data.spCost, initialSp: data.initialSp,
    minSp: data.params.sp_min, maxSp: data.params.sp_max, sluggish: data.params.sluggish };
}

export function wisdelCenters(frame, count, random) {
  if (!count) return [];
  if (frame.model.overload && random) return Array.from({ length: 4 }, () => Math.floor(random() * count));
  if (frame.model.overload) return Array(4).fill(null);
  return Array.from({ length: Math.min(count, frame.model.grenades ?? 1) }, (_, i) => i);
}

export function priorityPackets(frame, packet, options, order, count, hits, centers) {
  const { model } = frame;
  if (frame.ctx.profile.code === "wisdel" && !options.nonAttack) {
    const p = frame.ctx.talents[0]?.params ?? {};
    const m = frame.ctx.moduleBase;
    const shocks = 1 + (m["attack@enable_third_attack"] ?? 0) + (model.extraShocks ?? 0);
    const shockScale = model.shockScale ?? m["attack@append_atk_scale"] ?? 0.5;
    const prob = model.shadowProb ?? p["attack@prob"] ?? 0;
    const mainFactor = p["attack@main_atk_scale"] ?? 1;
    const beforeMain = model.overload ? model.overloadScale * frame.fx.atkMultiplier : packet.scale;
    return centers.flatMap((center, shot) => {
      const mainChance = center === null ? 1 / count : Number(center === order);
      const parts = [[true, mainChance], [false, 1 - mainChance]].flatMap(([main, weight]) => {
        if (!weight) return [];
        const scale = beforeMain * (main ? mainFactor : 1);
        return [{ ...packet, scale, weight },
          ...Array.from({ length: shocks }, () => ({ ...packet, scale: scale * shockScale, weight,
            label: "维什戴尔 · 余震", derived: true, noCrit: true }))];
      });
      if (prob) parts.push(...Array.from({ length: shocks }, (_, shock) => ({
        ...packet, scale: p["attack@bomb_atk_scale"], label: "好礼 · 残影爆炸",
        hitChance: prob, sharedRoll: shot + ":" + shock, derived: true, noCrit: true,
      })));
      return parts;
    });
  }
  if (model.cascade) hits = Math.max(0, hits - order);
  const scale = order > 0 && model.sideScale ? model.sideScale * frame.fx.atkMultiplier : packet.scale;
  return Array.from({ length: hits }, (_, i) => ({
    ...packet, scale: i && options.repeatScale ? scale * options.repeatScale : scale,
  }));
}

export function channelScale(model, ticks) {
  return model.pulseBase + model.pulseStep * Math.min(model.pulseCap, ticks);
}

export function priorityEffects(ctx, fx, model, mod) {
  const code = ctx.profile.code;
  const p = ctx.talents[0]?.params ?? {};
  const q = ctx.talents[1]?.params ?? {};
  const m = ctx.moduleBase;
  const a = ctx.assumptions;
  const source = (key, stage, value, label = ctx.talents[0]?.name) => mod(key, stage, value, label, ctx.op.source);
  const equipment = (key, stage, value) => mod(key, stage, value, ctx.armor?.name, ctx.armor?.source);
  const graded = ctx.enemy.elite || ctx.enemy.boss;
  switch (code) {
    case "acrbot":
      source("block", "add", q.block_cnt, ctx.talents[1]?.name);
      break;
    case "archet":
      const allyInterval = a.sniperAlly && ctx.armor?.id === "uniequip_003_archet" ?
        ctx.modulePhase?.effects.find(item => item.slot === 0 && !item.name)?.params.interval : null;
      fx.periodicSp = p.sp && p.interval ? { amount: p.sp, every: allyInterval || p.interval } : null;
      fx.initialSp += q["archet_e_t_2.sp"] ?? 0;
      fx.shieldSp = q.sp;
      if (ctx.armor?.id === "uniequip_002_archet" && !ctx.enemy.airborne) equipment("aspd", "add", m.attack_speed);
      if (ctx.armor?.id === "uniequip_003_archet" && ctx.enemy.airborne) fx.atkMultiplier *= m.atk_scale ?? 1;
      break;
    case "amgoat":
      source("atk", "rate", p.atk);
      if (q.sp_max > q.sp_min) fx.deploySpRange = [q.sp_min, q.sp_max];
      if (ctx.armor?.id === "uniequip_002_amgoat") fx.pen.res += m.magic_resist_penetrate_fixed ?? 0;
      if (ctx.armor?.id === "uniequip_003_amgoat") {
        if (graded) fx.spPerAttack = m.sp;
        if (graded && ctx.modulePhase.level > 1 && a.enterAt <= a.deployAt && fx.deploySpRange)
          fx.deploySpRange = [q.sp_max - 1, q.sp_max];
        const speed = ctx.rt.deploymentAspd ?? ((q.attack_speed_min ?? 0) + (q.attack_speed_max ?? 1) - 1) / 2;
        equipment("aspd", "add", speed);
      }
      break;
    case "mlynar": {
      if (!ctx.skillActive) source("block", "add", -ctx.panel.block, "解放者特性");
      const elapsed = ctx.rt.idleLock ?? Math.max(0, ctx.time - ctx.rt.offAt);
      const beforeFirstCast = ctx.rt.casts === 0 || ctx.skillActive && ctx.rt.casts === 1;
      const initial = beforeFirstCast ? m.init_atk ?? 0 : ctx.rt.liberatorCarry ?? 0;
      const charge = Math.min(2, initial + Math.floor(elapsed + EPSILON) * 0.05);
      fx.liberatorCharge = charge;
      source("atk", "rate", Math.max(0, charge * (model.liberatorFactor ?? 1) -
        (model.killDecay ?? 0) * (ctx.rt.skillKills ?? 0)), "解放者特性");
      const nearby = (ctx.enemy.nearbyTargets ?? ctx.enemy.targets) >= p.cnt;
      fx.atkMultiplier *= (nearby ? p.atk_scale_up : p.atk_scale_base) ?? 1;
      break;
    }
    case "logos":
      fx.logosProc = p.prob ? { event: EVENT.HIT, label: ctx.talents[0].name, type: "arts", scale: p.atk_scale,
        prob: p.prob, count: p.emit_count ?? 1, derived: true, uniform: true, separateRolls: true,
        elementAtNecrosis: p.element_atk_scale, grantsSp: graded ? m.sp : 0 } : null;
      if (fx.logosProc) fx.procs.push(fx.logosProc);
      if (graded) fx.spPerAttack = m.sp ?? 0;
      if (q.magic_resistance && (ctx.rt.theory || ctx.rt.logosMarked))
        fx.resMods.push(modifier("res", "add", q.magic_resistance, "剜魂具辞", ctx.op.source));
      if (q.atk_addition && (ctx.rt.theory || ctx.rt.logosMarked)) fx.artsExtraAtk = q.atk_addition;
      if (m.ep_damage_ratio) fx.procs.push({ event: EVENT.DAMAGE, label: ctx.armor.name,
        type: "injury", injuryKind: "dark", damageRatio: m.ep_damage_ratio, ifType: "arts", derived: true });
      break;
    case "oxi": {
      const rage = Math.min(p.arcane_max ?? 0, (ctx.rt.talulahRage ?? 0) * (p.arcane_step ?? 0));
      if (rage > 0) {
        fx.typeScales.arts = 1 + rage;
        fx.typeScales.element = 1 + rage;
        fx.notes.push("绝不妥协 · 怒火伤害倍率 ×" + (1 + rage));
      }
      if (p.ep_damage_ratio) fx.procs.push({ event: EVENT.DAMAGE, label: ctx.talents[0].name,
        type: "injury", injuryKind: "burn", damageRatio: p.ep_damage_ratio, ifType: "arts", derived: true });
      const stacks = ctx.rt.counterStacks?.filter(end => end > ctx.time).length ?? 0;
      if (stacks && ctx.skill.kind === "reactive") {
        source("atk", "rate", ctx.skill.stackAtk * stacks, ctx.source.name);
        source("def", "rate", ctx.skill.stackDef * stacks, ctx.source.name);
        model.targets = "blocked";
      }
      break;
    }
    case "chen3":
      source("atk", "rate", p.atk);
      source("aspd", "add", p.attack_speed);
      if (ctx.talents[0]) fx.weak = true;
      if (a.blocked === 0) equipment("aspd", "add", m.attack_speed);
      break;
    default: break;
  }
}
