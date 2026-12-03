import { EPSILON, EVENT, frameTime, secondsToFrames } from "./rules.mjs";

export const regulationOperators = new Set(["blkkgt", "leizi2", "aglna2"]);
export const regulationModules = new Set(["uniequip_002_blkkgt", "uniequip_003_blkkgt", "uniequip_002_leizi2"]);

export function regulationSkill(skill, buffs, strike, fps, assumptions, config) {
  const p = skill.params;
  switch (skill.id) {
    case "skchr_blkkgt_1":
      return { ...strike, scale: p.atk_scale_s1, hits: 2, targets: p.max_target, groundOnly: true };
    case "skchr_blkkgt_2": {
      const measured = (Number(config.skillFrames) || 0) / fps;
      const lastHit = (p["blkkgt_s_2[blocked].trig_cnt"] - 1) * (assumptions.hitGap || 0);
      return { ...buffs, kind: "sequence", stop: true, scale: p.dot_scale, targets: p.max_target, groundOnly: true,
        hits: p["blkkgt_s_2[not_blocked].trig_cnt"], degenBlockedHits: p["blkkgt_s_2[blocked].trig_cnt"],
        duration: frameTime(Math.max(0, measured, lastHit), fps), sequence: [{ at: 0, guaranteedCrit: p.prob === 1 }],
        assumed: "无声的嘲笑按前 N 个目标被阻挡逐目标结算。可输入实测技能总帧数查看爆发 DPS" };
    }
    case "skchr_blkkgt_3": {
      const interval = p.d_hit_interval;
      const last = 10 * interval + (assumptions.degenFinalDelay ?? interval);
      return { ...buffs, kind: "sequence", stop: true, airborneAttack: true, type: "physical",
        fixedFrames: secondsToFrames(interval, fps), duration: last, targets: p.max_target,
        hits: 1, sequence: Array.from({ length: 11 }, (_, i) => ({
          at: i === 10 ? last : (i + 1) * interval, scale: i === 10 ? p.e_atk_scale_end : p.d_atk_scale,
          guaranteedCrit: p.prob === 1, label: i === 10 ? "归于宁静 · 终结斩击" : skill.name,
        })),
        assumed: "归于宁静前十斩每 0.3 秒一次，终结斩击延迟可录入实测值。拖拽采用固定命中条件" };
    }
    case "skchr_leizi2_1":
      return { ...buffs, kind: "sequence", stop: true, duration: 0.5, leiziRetain: true, targets: "all",
        sequence: [{ at: 0.5, scale: p["attack@atk_scale_s1"], groundOnly: true,
          hits: assumptions.leiziDirections ?? 1, applyAtkMultiplier: true }],
        assumed: "浩气长存按每个地面目标覆盖的方向数结算，斩击估算在 0.5 秒窗口末端" };
    case "skchr_leizi2_2":
      return { ...buffs, attack: true, airborneAttack: true, scale: p["attack@atk_scale_s2"],
        targets: p["attack@max_target_s2"], changingAttack: true,
        leiziGrowth: { atk: p.thunder_atk, cap: p.thunder_max_stack_cnt },
        assumed: "正霆摄威的范围以配置地块表示。静态以长期落雷频率估算增攻，时间轴按地块计数" };
    case "skchr_leizi2_3":
      return { ...buffs, attack: true, airborneAttack: true, scale: p["attack@atk_scale_s3"],
        leiziCurrent: { radius: p["attack@range_radius"], scale: p["attack@atk_scale_current"],
          prob: p.prob, tremble: p.not_combat, launchEvery: 0.28, hitEvery: 0.6 },
        assumed: "天地通明逐目标结算主斩溅射和电流。电流反弹和命中数采用场景参数" };
    case "skchr_aglna2_1":
      return { ...buffs, kind: "passive", airborneAttack: true, aglnaFlight: true, targets: p["attack@max_target"] };
    case "skchr_aglna2_2":
      return { ...buffs, type: "arts", airborneAttack: true, aglnaFlight: true, targets: p["attack@max_target"],
        startAnimation: p.chant_duration,
        aglnaGlide: { levitate: p.buff_duration_levitate, grounded: p.buff_duration_ground_bound },
        assumed: "重力自定义的 2.5 秒吟唱独立计入充能后的停机，滑翔路径按固定场景估算" };
    case "skchr_aglna2_3":
      return { ...buffs, stop: true, script: "ammo", airborneAttack: true, aglnaFlight: true,
        ammo: p["attack@trigger_time"], scale: p["attack@atk_scale"], targets: p["attack@max_target"],
        airborneExtraTarget: true,
        assumed: "酸橙的心事每轮消耗一发弹药，第四目标仅对空。移动路线和中断另计" };
    default: return null;
  }
}

export function regulationEffects(ctx, fx, model, mod) {
  const { code } = ctx.profile;
  const [first, second] = ctx.talents;
  const p = first?.params ?? {};
  const q = second?.params ?? {};
  if (code === "blkkgt") {
    const name = ctx.armor?.name;
    const url = ctx.armor?.source;
    if (ctx.armor?.id === "uniequip_002_blkkgt" && ctx.skillActive)
      fx.damageMods.push({ value: ctx.moduleBase.damage_scale, label: name, url });
    if (ctx.armor?.id === "uniequip_003_blkkgt") {
      fx.pen.def += ctx.moduleBase.def_penetrate_fixed ?? 0;
      mod("atk", "rate", q.atk, name, url);
    }
    const arrived = Math.max(ctx.assumptions.enterAt, ctx.assumptions.deployAt, ctx.rt.targetBornAt ?? 0);
    const entryMark = !ctx.enemy.airborne && ctx.time + EPSILON >= arrived && ctx.time < arrived + (q.not_combat ?? 0) - EPSILON;
    fx.degen = { prob: p.prob, scale: p.atk_scale, duration: p.not_combat, pen: q.def_penetrate ?? 0,
      marked: entryMark || ctx.enemy.status === "tremble" || (ctx.rt.trembleUntil ?? 0) > ctx.time + EPSILON };
  }
  if (code === "leizi2") {
    const trait = ctx.state.branchParams;
    const idle = ctx.rt.idleLock ?? Math.max(0, ctx.time - ctx.rt.offAt);
    const liberation = Math.min(trait.atk, (ctx.moduleBase.init_atk ?? 0) + trait.atk * Math.floor(idle + EPSILON) / trait.max_stack_cnt);
    mod("atk", "rate", liberation, "解放者特性", ctx.op.source);
    if (!ctx.skillActive && !ctx.enemy.airborne) mod("block", "scale", 0, "解放者特性", ctx.op.source);
    if (ctx.skillActive) fx.atkMultiplier *= p["atk_scale[skill_up]"] ?? 1;
    if (p.interval) fx.leiziThunder = { name: first.name, scale: p.atk_scale_t * fx.atkMultiplier,
      every: (secondsToFrames(p.interval, ctx.assumptions.fps) + 1) / ctx.assumptions.fps };
    if (ctx.skillActive && q.atk_scale_t2) model.opening = {
      type: "arts", targets: "all", hits: 1, scale: q.atk_scale_t2 * fx.atkMultiplier,
      nonAttack: true, label: second.name + " · 开技落雷", hitStatus: { kind: "tremble", duration: q.not_combat, prob: 1 },
    };
    if (model.leiziGrowth) {
      const { cap, atk } = model.leiziGrowth;
      mod("atk", "rate", Math.min(cap, ctx.rt.leiziStacks ?? 0) * atk, ctx.source.name + " · 落雷增攻", ctx.op.source);
    }
  }
  if (code === "aglna2") {
    if (model.airborneExtraTarget) {
      model.targets -= Number(!ctx.enemy.airborne);
      const condition = ctx.enemy.airborne && ctx.assumptions.blocked > 0 ? "blocked" : "unblocked";
      model.aspd = ctx.source.params["aglna2_s_3[" + condition + "].attack_speed"];
    }
    if (model.aglnaFlight) {
      mod("atk", "rate", q.atk, second?.name, ctx.op.source);
      if (!ctx.enemy.airborne) mod("block", "scale", 0, "巡空者特性", ctx.op.source);
    }
    if (p.atk_scale_lo) {
      const weight = ctx.enemy.weight == null ? Infinity : ctx.enemy.weight - Number(!!model.aglnaFlight);
      fx.procs.push({ event: EVENT.DAMAGE, type: "arts", scale: weight <= p.mass_level ? p.atk_scale_hi : p.atk_scale_lo,
        label: first.name, derived: true });
    }
  }
}

export function leiziCurrentPacket(frame) {
  const current = frame.model.leiziCurrent;
  return { type: "arts", atk: frame.attrs.atk, scale: current.scale * frame.fx.atkMultiplier,
    label: "天地通明 · 电流", derived: true, nonAttack: true, noCrit: true };
}

export function degenDamageCases(frame, packet, random) {
  const talent = frame.fx.degen;
  if (!talent?.prob || packet.type !== "physical" || packet.noSource || packet.derived || packet.noCrit) return [packet];
  const proc = packet.guaranteedCrit ? 1 : talent.prob;
  const prior = talent.marked ? 1 : packet.degenMarkChance ?? 0;
  const enhanced = { ...packet, scale: (packet.scale ?? 1) * talent.scale, degenPen: talent.pen, degenProc: true };
  const marked = { ...packet, degenPen: talent.pen };
  if (random) return [proc === 1 || random() < proc ? enhanced : prior ? marked : packet];
  const w = packet.weight ?? 1;
  return [[enhanced, proc], [marked, (1 - proc) * prior], [packet, (1 - proc) * (1 - prior)]]
    .filter(([, weight]) => weight > 0).map(([part, weight]) => ({ ...part, weight: w * weight }));
}
