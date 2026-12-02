import { attackTiming, bound, damagePacket } from "./rules.mjs";

export const MORPHIS_CODE = "morphs";
export const MORPHIS_MODULE = "uniequip_002_morphs";
export const KALTON_ID = "token_10073_morphs_ghost";

export function morphisSkill(skill, buffs) {
  const p = skill.params;
  switch (skill.id) {
    case "skchr_morphs_1":
      return { ...buffs, kind: "instant", duration: 0, targets: "all", scale: p.base_atk_scale,
        stars: { rate: p.extra_atk_scale, cap: p.max_stack_cnt },
        assumed: "群星按填写的星星层数计算静态首轮。时间轴随卡尔顿被击倒更新星星，瞬发窗口可录入实测帧" };
    case "skchr_morphs_2":
      return { ...buffs, targets: p["attack@max_target"], tokenLimit: p["talent@skill_token_cnt_add"],
        nightmare: { prob: p["attack@sleep_prob"], duration: p["attack@sleep"], wakeScale: p["attack@wake_atk_scale"] },
        assumed: "静态技能计算已配置的接敌卡尔顿。噩梦召唤及 40% 生命惊醒阈值由时间轴结算" };
    case "skchr_morphs_3":
      return { ...buffs, scale: p["attack@atk_scale"], targets: p["attack@max_target"],
        tokenLimit: p["talent@skill_token_cnt_add"], spawnTokens: p.spawn_cnt_start, splash: p["attack@splash_atk_scale"],
        extraSpawn: p["talent@skill_spawn_prob"], transfer: p.damage_morphs_resistance,
        assumed: "时间轴模拟卡尔顿的攻击、阵亡和反复生成。溅射范围及接敌数量由战斗参数指定" };
    default:
      return null;
  }
}

export function morphisEffects(ctx, fx, model) {
  if (ctx.profile.code !== MORPHIS_CODE) return;
  const talent = ctx.talents[1]?.params;
  if (talent) {
    const stacks = ctx.rt.theory ? ctx.assumptions.kaltonWaltz : ctx.rt.kaltonWaltz ?? 0;
    const max = talent["morphs_t_2[penetrate].max_stack_cnt"];
    fx.pen.res += Math.min(stacks, max) * talent.pen_per_stack;
  }
  if (model.stars) {
    const stacks = ctx.rt.theory ? ctx.assumptions.morphStars : ctx.rt.morphStars ?? 0;
    model.scale *= 1 + model.stars.rate * Math.min(stacks, model.stars.cap);
  }
  if (ctx.armor?.id === MORPHIS_MODULE && ctx.assumptions.kaltonBlocked && !ctx.enemy.airborne)
    fx.kaltonBlockedPower = ctx.moduleBase.atk_scale;
}

export function kaltonProfile(ctx) {
  if (ctx.profile.code !== MORPHIS_CODE) return null;
  const token = ctx.db.tokens[KALTON_ID];
  const [first, last] = token?.panels?.[ctx.state.phase] ?? [];
  if (!first || !last) return null;
  const fraction = bound((ctx.state.actualLevel - first.level) / Math.max(1, last.level - first.level), 0, 1);
  const atLevel = key => Math.round(first[key] + (last[key] - first[key]) * fraction);
  return {
    name: token.name, atk: atLevel("atk"), hp: atLevel("hp"), res: first.res,
    interval: attackTiming(first.interval, first.aspd).seconds, cap: ctx.talents[0].params.max_token_cnt,
  };
}

export function kaltonStaticOutput(frame, duration = Infinity) {
  const unit = kaltonProfile(frame.ctx);
  if (!unit || frame.enemy.airborne) return null;
  const { kaltonStarting, kaltonContact, firstAttack } = frame.assumption;
  const count = Math.min(kaltonContact, unit.cap + (frame.model.tokenLimit ?? 0),
    kaltonStarting + (frame.model.spawnTokens ?? 0));
  if (!count) return null;
  const result = damagePacket({ type: "arts", fixed: unit.atk, label: unit.name, source: unit.name }, frame.enemy,
    { resMods: frame.damageEffects.resMods, frail: frame.damageEffects.frail, typeFrail: frame.damageEffects.typeFrail });
  const perSecond = count * result.amount / unit.interval;
  const first = Math.max(firstAttack, unit.interval);
  const volleyCount = Number.isFinite(duration) ? Math.max(0, Math.ceil((duration - first - 1e-8) / unit.interval)) : 0;
  return { row: { ...result, amount: perSecond }, damage: volleyCount * count * result.amount };
}

export function morphisSplash(frame, description, options, order, directTargets, hits) {
  if (!frame.model.splash || options.nonAttack || !frame.assumption.morphCluster) return null;
  const direct = order < directTargets;
  const splashHits = directTargets - Number(direct);
  const packet = description.packet;
  const extras = Array.from({ length: splashHits }, () => ({ ...packet,
    scale: frame.model.splash * frame.fx.atkMultiplier, label: "美梦无尽时 · 溅射", nonAttack: true }));
  return direct ? [...Array(hits).fill(packet), ...extras] : extras;
}
