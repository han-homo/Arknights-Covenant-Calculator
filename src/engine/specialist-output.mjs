import { bound, EVENT, EPSILON, frameTime } from "./rules.mjs";

export const specialistOperators = new Set(["angel", "angel2", "hsgma2", "chyue", "oblvns", "clemnt"]);
export const specialistModules = new Set([
  "uniequip_002_angel", "uniequip_003_angel", "uniequip_002_angel2", "uniequip_002_hsgma2",
  "uniequip_002_chyue", "uniequip_003_chyue", "uniequip_002_oblvns",
]);

export function candidateSkill(op, state) {
  if (!op.candidate || op.userImported) return null;
  const code = op.charId.split("_").at(-1);
  if (!specialistOperators.has(code) && !["morphs", "leizi2", "aglna2"].includes(code)) return null;
  return state.skills.find(skill => skill.index === 2) ?? null;
}

export function specialistSkill(skill, buffs, strike) {
  const p = skill.params;
  const rate = p["attack@atk_scale"];
  const shots = p["attack@trigger_time"];
  const magazine = { ...buffs, script: "ammo", ammo: shots, ammoSpent: 1, scale: rate };
  switch (skill.id) {
    case "skchr_angel_1":
      return { ...strike, hits: p.times };
    case "skchr_angel_2":
      return { ...buffs, scale: rate, hits: p["attack@times"] };
    case "skchr_angel_3":
      // The client applies this individual skill's base_attack_time entry twice.
      return { ...buffs, scale: rate, hits: p["attack@times"], intervalFlat: 2 * p.base_attack_time };
    case "skchr_angel2_1":
      return { ...magazine, assumed: "按逐次射完弹药估算。主动停技齐射和随机目标另计" };
    case "skchr_angel2_2":
      return { ...magazine, stealAspd: p.steal, stealAmmo: p.addtional_ammo_each,
        assumed: "按逐次射完弹药估算。可设置偷取队友攻速，生命值阈值按填入的快照判断" };
    case "skchr_angel2_3":
      return { ...magazine, ammo: shots / 5, ammoSpent: 5, hits: 5, deliveryScale: p["attack@cannon_atk_scale"],
        assumed: "投递坐标只在首轮使用。轰炸假定目标均在溅射范围内，队友回场的输出另计" };
    case "skchr_hsgma2_1":
      return { ...buffs, kind: "permanent", type: "arts", reflectArts: p.atk_scale,
        assumed: "反伤与受击回技按填写的受击间隔结算。坚忍取生命值快照" };
    case "skchr_hsgma2_2":
      return { ...strike, type: "arts", scale: rate, hits: 3, targets: "strictly-blocked",
        shield: { scale: p.shield_atk_scale, every: p.interval },
        assumed: "三连击按阻挡人数计算，飞盾按填写的接触次数估算命中和减速时长" };
    case "skchr_hsgma2_3":
      return { ...buffs, type: "arts", airborneAttack: true, hits: 2, targets: p["attack@max_target"],
        deathDuration: p.before_dead_duration,
        assumed: "坚忍取生命值快照。只有设置提前停技时才会进入四连击并离场" };
    case "skchr_chyue_1":
      return { ...strike, fullChargeBurst: true, assumed: "可在战斗参数指定是否等到三层并全部消耗。止戈按持续接敌估算" };
    case "skchr_chyue_2":
      return { ...buffs, kind: "instant", scale: p.atk_scale, targets: p.max_target, airborneAttack: true,
        chongLift: p.atk_scale_down, assumed: "追加段只对可被浮空且已有止戈标记的目标估算。技能动作帧可手动填写" };
    case "skchr_chyue_3":
      return { ...strike, kind: "instant", targets: "all", groundOnly: true, chongThreshold: p.cast_cnt,
        assumed: "第五次后普攻变为二连击并多回复 1 点技力，之后技能有两段。周期值取变身后，动作帧可手动填写" };
    case "skchr_oblvns_1":
      return { ...buffs, kind: "instant", type: "arts", activationCharges: skill.charges,
        notes: Array.from({ length: 8 }, (_, i) => p[i ? "atk_scale_" + (i + 1) : "atk_scale"]),
        assumed: "持续接敌下蓄满两层自动释放，每次消耗一层。按八个音符命中同一代表目标估算" };
    case "skchr_oblvns_2":
      return { ...buffs, kind: "passive", duration: Infinity, timbre: { aspd: p["attack@attack_speed"], atkRate: p["attack@atk"] },
        assumed: "按选定的固定音色和 Fever 状态估算。钢琴音符穿过的目标按同一路径排列" };
    case "skchr_oblvns_3":
      return { ...buffs, scale: rate, aspd: p["attack@attack_speed"], dualNotes: true,
        assumed: "两组音符各两段。相同防抗的敌人按同一代表目标估算，Fever 的团队时序另计" };
    case "skchr_clemnt_1":
      return { ...strike, injuryRatio: p.ep_damage_ratio, injuryKind: "water",
        assumed: "静态值展示伤害及侵蚀损伤，爆发和永久减防由时间轴结算" };
    case "skchr_clemnt_2":
      return { ...buffs, groundOnly: true, scale: p["attack@aoe_atk_scale"], targets: p["attack@max_target"],
        vortex: { scale: p["attack@physical_atk_scale"], injury: p["attack@water_element"] },
        assumed: "先结算放逐舱飞行缴械。填写漩涡首次命中后按每秒持续接敌估算，侵蚀爆发及减防由时间轴结算" };
    case "skchr_clemnt_3":
      return { ...buffs, kind: "permanent", duration: Infinity, scale: rate, groundOnly: true,
        targets: p["attack@max_target"], injuryRatio: p["attack@ep_damage_ratio"], injuryKind: "water",
        elementAmmo: { rounds: p.trigger_time, physical: p.s3_atk_scale, element: p.ep_damage_scale,
          hits: p.audio_trigger_cnt, life: p.projectile_life_time, markTime: p.ep_break_duration },
        assumed: "静态技能 DPS 只计常规攻击。时间轴按同一地块估算侵蚀标记、扣弹及相隔 1 秒的三次轰炸" };
    default:
      return null;
  }
}

export function specialistEffects(ctx, fx, model, mod) {
  const { profile: { code }, op, armor, enemy, assumptions: a, talents, moduleBase, rt, skill, skillActive } = ctx;
  if (!specialistOperators.has(code)) return;
  const [first, second] = talents;
  const p = first?.params ?? {};
  const q = second?.params ?? {};
  const add = (key, stage, value, name = first?.name) => mod(key, stage, value, name, op.source);
  switch (code) {
    case "angel":
      add("aspd", "add", p.attack_speed);
      add("atk", "rate", q.atk, second?.name);
      add("hp", "rate", q.max_hp, second?.name);
      if (armor?.id === "uniequip_002_angel") fx.airbornePower = moduleBase.atk_scale;
      if (armor?.id === "uniequip_003_angel") {
        if (!enemy.airborne) add("aspd", "add", moduleBase.attack_speed, armor.name);
        if (p.def_penetrate_fixed) {
          const count = rt.theory ? p.max_stack_cnt :
            ctx.time - (rt.angelLastAttack ?? -Infinity) < p.duration - EPSILON ? rt.angelPenStacks ?? 0 : 0;
          fx.angelPen = p;
          fx.pen.def += p.def_penetrate_fixed * count;
        }
      }
      break;
    case "angel2":
      if (skill.ammoSpent) add("atk", "rate", q.atk * q.mult, second?.name);
      if (a.actorHpRatio > moduleBase["angel2_tr[e].hp_ratio"])
        add("sp", "add", moduleBase["angel2_tr[e].sp_recovery_per_sec"], armor.name);
      if (model.stealAspd && a.angel2Steal) {
        model.aspd += model.stealAspd;
        model.ammo += model.stealAmmo;
      }
      if (model.ammoSpent && p.prob) fx.procs.push({ event: EVENT.ATTACK, type: "physical", scale: p.aoe_atk_scale,
        prob: p.prob, count: model.ammoSpent, separateRolls: true, derived: true, aoe: true,
        delayEvery: 0.1, label: first.name });
      if (model.deliveryScale && a.angel2Delivery && rt.casts === 1) model.opening = {
        type: "physical", hits: 1, targets: "all", scale: model.deliveryScale,
        groundOnly: true, nonAttack: true, derived: true, label: "使命必达！ · 投递溅射",
      };
      break;
    case "hsgma2": {
      if (q.min_hp_ratio != null) {
        const lost = bound((q.max_hp_ratio - a.actorHpRatio) / (q.max_hp_ratio - q.min_hp_ratio), 0, 1);
        add("atk", "rate", lost * q.min_atk + (lost === 1 ? q.atk ?? 0 : 0), second.name);
        add("res", "add", lost * q.min_magic_resistance, second.name);
      }
      if (moduleBase.atk_scale) {
        fx.procs.push({ event: EVENT.HIT, type: "arts", scale: moduleBase.atk_scale, derived: true, label: armor.name });
        fx.receivedArts = { scale: moduleBase.atk_scale, label: armor.name };
      }
      if (model.shield) {
        // Contact reduces the shield's 90°/s rotation to 20%. Estimate contact time
        // from the number of half-second hits in one shared collision zone.
        const openFlight = 365 / 90;
        model.duration = frameTime(openFlight + 0.8 * a.hoshiShieldHits * model.shield.every, a.fps);
      }
      if (model.deathDuration && a.hoshiCloseAt > 0 && a.hoshiCloseAt < model.duration) {
        const closeAt = frameTime(a.hoshiCloseAt, a.fps);
        model.duration = closeAt + model.deathDuration;
        model.withdrawOnEnd = true;
        model.changingAttack = true;
        if (ctx.time - rt.castAt >= closeAt - EPSILON) model.hits = 4;
      }
      break;
    }
    case "chyue": {
      if (armor?.id === "uniequip_003_chyue" && a.actorHpRatio > moduleBase.hp_ratio)
        add("aspd", "add", moduleBase.attack_speed, armor.name);
      if (p.prob) fx.chongMark = p;
      if (skill.chongThreshold && !skillActive && rt.casts >= skill.chongThreshold) {
        model.hits = 2;
        fx.extraAttackSp = 1;
      }
      if (model.chongThreshold && rt.casts > model.chongThreshold) model.hits = 2;
      if (model.fullChargeBurst && a.chargedSkill) {
        model.hits = ctx.source.charges;
      }
      break;
    }
    case "oblvns": {
      add("aspd", "add", q.attack_speed, second?.name);
      if (enemy.targets >= 2) add("aspd", "add", moduleBase.attack_speed, armor?.name);
      model.rangedFull = true;
      // Sakiko samples blocking at note emission. A flying target cannot establish blocking.
      model.scale = (model.scale ?? 1) *
        (a.blocked > 0 && !enemy.airborne || skillActive && ctx.modulePhase?.level >= 2 ? 1 : ctx.state.branchParams.atk_scale);
      const activeNotes = model.notes?.length ?? (model.dualNotes ? 4 : model.timbre && a.sakikoFever ? 2 : 1);
      const notes = Math.min(p.max_cnt, a.sakikoNotes + activeNotes);
      fx.pen.defRate += notes * p.def_penetrate_ratio;
      fx.pen.resRate += notes * p.magic_resist_penetrate_ratio;
      if (model.timbre) {
        if (a.sakikoOrgan) {
          model.type = "arts";
          model.aspd = model.timbre.aspd;
        } else {
          model.atkRate = model.timbre.atkRate;
          model.targets = "all";
        }
        model.hits = activeNotes;
      }
      break;
    }
    case "clemnt": {
      if (model.vortex) {
        model.attackDelay = a.clemLaunchDelay;
        model.changingAttack = true;
      }
      const trait = ctx.state.traits.find(row => row.params.ep_type === "WATER")?.params;
      const egir = ctx.bonds.view.egirShip;
      if (trait && egir?.active) fx.waterRecovery = 1 + trait.ep_break_recover_speed_base *
        Math.floor((egir.permanent + egir.temporary + (rt.bondDelta.egirShip ?? 0)) / trait.denominator);
      break;
    }
  }
}

export function specialistPackets(frame, packet, options, hits) {
  if (options.nonAttack) return null;
  const { model } = frame;
  if (model.notes) return model.notes.map(scale => ({ ...packet, scale: scale * frame.specs.scale, weak: false, noCrit: true }));
  if (model.dualNotes) return ["physical", "physical", "arts", "arts"]
    .map(type => ({ ...packet, type, weak: false, noCrit: true }));
  if (frame.ctx.profile.code === "oblvns")
    return Array.from({ length: hits }, () => ({ ...packet, weak: false, noCrit: true }));
  if (model.chongLift) return [
    { ...packet, nonAttack: true },
    { ...packet, scale: model.chongLift * frame.fx.atkMultiplier, nonAttack: true, chongLift: true },
  ];
  return null;
}

export function chongMarkProbability(frame, interval = frame.interval) {
  const mark = frame.fx.chongMark;
  if (!mark) return 0;
  if (!frame.ctx.rt.theory) return frame.ctx.rt.chongMarkUntil > frame.ctx.time + EPSILON ? 1 : 0;
  const hits = frame.ctx.skill.chongThreshold && frame.ctx.rt.casts >= frame.ctx.skill.chongThreshold ? 2 : 1;
  const recent = Math.max(0, Math.ceil((mark.up_duration - EPSILON) / interval) - 1) * hits;
  return 1 - (1 - mark.prob) ** recent;
}

export function chongCanLift(frame) {
  return !frame.enemy.airborne && !frame.enemy.levitateImmune;
}

export function vortexImpacts(frame) {
  const { vortex, duration } = frame.model;
  const first = frame.assumption.clemVortexAt;
  if (!vortex || first < 0 || first > duration) return [];
  return Array.from({ length: Math.floor(duration - first + EPSILON) + 1 }, (_, i) => ({
    at: frameTime(first + i, frame.assumption.fps), type: "physical", hits: 1, targets: "all", scale: vortex.scale,
    groundOnly: false, nonAttack: true, label: "风暴潮 · 漩涡",
  }));
}

export function shieldImpacts(frame) {
  const shield = frame.model.shield;
  if (!shield || frame.enemy.airborne) return [];
  return Array.from({ length: frame.assumption.hoshiShieldHits }, (_, index) => ({
    at: (index + 1) * shield.every, type: "arts", hits: 1, targets: "all", scale: shield.scale,
    label: "无始无明 · 飞盾", nonAttack: true,
  }));
}

export function requiredSkillSp(ctx, cost) {
  return cost * (ctx.skill.fullChargeBurst && ctx.assumptions.chargedSkill ?
    ctx.source.charges : ctx.skill.activationCharges ?? 1);
}

export function spentSkillSp(ctx, cost) {
  return cost * (ctx.skill.fullChargeBurst && ctx.assumptions.chargedSkill ? ctx.source.charges : 1);
}
