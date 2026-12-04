import { attribute, attackTiming, modifier, damagePacket, normalizeAssumptions, normalizeEnemy, targetDamageEffects, integerInput, numberInput, FORMULAS, TERMS, EVENT, EPSILON, bound, secondsToFrames, frameTime } from "./rules.mjs";
import { associatedBonds, equippedOperator, resolveBonds, SEASON_RECORD, seasonModifiers } from "./season.mjs";
import { MORPHIS_CODE, MORPHIS_MODULE, morphisEffects } from "./morphis.mjs";
import { candidateSkill, chongCanLift, chongMarkProbability, specialistEffects, specialistModules, specialistOperators, specialistPackets } from "./specialist-output.mjs";
import { basicProfile, skillProfile, canModelModule } from "./profiles.mjs";
import { priorityEffects, priorityModules, priorityPackets } from "./priority.mjs";
import { expandedModules, expandedOperators, outputEffects } from "./season-output.mjs";
import { additionalEffects, additionalModules } from "./extended-output.mjs";
import { regulationOperators, regulationModules, regulationEffects, degenDamageCases } from "./regulation-output.mjs";
import { splashGeometry, splashKind } from "./splash.mjs";
import { alliedAmplifiers, amplifierRows, damageWithAmplifiers } from "./support.mjs";

const rawModifierKeys = { ATK: "atk", DEF: "def", MAX_HP: "hp", MAGIC_RESISTANCE: "res",
  ATTACK_SPEED: "aspd", BASE_ATTACK_TIME: "interval", SP_RECOVERY_PER_SEC: "sp", BLOCK_CNT: "block" };
const moduleKeys = { atk: "atk", def: "def", max_hp: "hp", magic_resistance: "res",
  attack_speed: "aspd", base_attack_time: "interval", sp_recovery_per_sec: "sp", block_cnt: "block" };
const rawStage = { ADDITION: "add", ADDTION: "add", MULTIPLIER: "rate", FINAL_ADDITION: "finalAdd", FINAL_SCALER: "scale" };
const attackThresholdNotes = {
  sargonShip: "其他干员的技能触发通过队友预设次数表示",
  egirShip: "吞噬按手动填写的目标基础攻击力结算，未运行站位与复活模型",
  siracusaShip: "静态叙拉古真伤取当前快照时点。裁度的随机异常与范围真伤由时间轴估算",
  lethaniaShip: "莱塔尼亚召唤物在时间轴里可按固定接敌距离估算",
  kjeragShip: "谢拉格寒风由时间轴施加。耶拉策略的雪山巨人按固定接敌估算",
};
const dynamicEquipmentIds = new Set(["trap_1131_acarm131", "trap_1155_acarm155", "trap_1040_acarm040",
  "trap_1132_acarm132", "trap_1149_acarm149", "trap_1151_acarm151", "trap_1062_acarm062",
  "trap_1140_acarm140", "trap_1068_acarm068", "trap_1158_acarm158", "trap_1125_acarm125", "trap_1154_acarm154"]);
const extraStrategies = new Set(["band_amiya", "band_weakness", "band_ioleta", "band_qalaisa",
  "band_sargon", "band_kazimier", "band_siracusa", "band_price", "band_rich", "band_lmlee", "band_jesica",
  "band_cannot", "band_fund", "band_mlynar", "band_kjerag", "band_kjerag2", "band_harold", "band_pepe"]);

export function stateSkill(opState, id) {
  if (id === "none") return null;
  if (id && id !== "default") return opState.skills.find(skill => skill.id === id) ?? null;
  return opState.skills.find(skill => skill.index === opState.defaultSkill) ?? null;
}

export function prepareCombat(db, config, env) {
  const op = db.operators.find(entry => entry.id === config.operator);
  const stateKey = config.state === "elite" ? "elite" : "initial";
  const state = op?.states[stateKey];
  if (!state || !["atk", "hp", "def", "res", "interval", "aspd", "sp", "block"].every(key => Number.isFinite(state.panel?.[key])) ||
      state.panel.interval <= 0) return { error: "缺少本状态的有效赛季面板", op };
  const profile = basicProfile(op);
  const specialBranch = ["snhunt", "veen", "ebnhlz", "sbell2", "whitw2", "alga"].includes(profile.code);
  if (expandedOperators.has(profile.code) && (op.userImported || specialBranch && !state.branchParams))
    return { error: "缺少专属特性或天赋的可验证数据。可在数据状态恢复内置资料", op };
  if ((specialistOperators.has(profile.code) || profile.code === MORPHIS_CODE || regulationOperators.has(profile.code)) && op.userImported)
    return { error: "该干员的专属机制需要内置赛季资料。可在数据状态恢复内置资料", op };
  const source = !config.skill || config.skill === "default" ? candidateSkill(op, state) ?? stateSkill(state, config.skill) : stateSkill(state, config.skill);
  const assumptions = normalizeAssumptions(env.assumptions);
  for (const key of ["deployAt", "enterAt", "snapshot", "seconds"])
    assumptions[key] = frameTime(assumptions[key], assumptions.fps);
  const skill = skillProfile(source, assumptions.fps, assumptions, { ...config, skillFrames: integerInput(config.skillFrames, 0, 0, 3600) });
  if (profile.code === "aglina" && source?.index > 0) {
    profile.enabled = false;
    profile.mode = "dormant";
  }
  const armorId = config.module === "none" ? null : config.module && config.module !== "default" ?
    config.module : state.moduleLevel > 0 ? state.module : null;
  const armor = state.phase >= 2 && armorId ? op.modules.find(item => item.id === armorId) : null;
  const gearRank = integerInput(config.moduleRank, state.moduleLevel || 1, 1, 3);
  const modulePhase = armor?.levels.find(item => item.level === gearRank);
  const equipment = equippedOperator(op, stateKey, config.equipment ?? [], db);
  const bondIds = associatedBonds(state, equipment);
  const bonds = resolveBonds(db, env, { op, stateKey, bondIds, equipment });
  const enemy = normalizeEnemy(env.enemy);
  const enemyRecord = env.enemyId ? db.enemies.find(record => record.id === env.enemyId) : null;
  if (enemy.ordinaryHp === null && enemyRecord?.scope === "season-boss-base")
    enemy.ordinaryHp = enemyRecord.panel.hp ?? 0;
  const amplifiers = alliedAmplifiers(db, assumptions, op.charId);
  const geometry = splashGeometry(assumptions, enemy.targets, profile.code);
  const talentRank = integerInput(config.potential, 0, 0, op.potentials.length);
  const talents = state.talents.map((candidates, slot) => {
    const talent = candidates.filter(item => (item.potential ?? 0) <= talentRank).at(-1);
    const upgrade = (regulationModules.has(armor?.id) || priorityModules.has(armor?.id) || expandedModules.has(armor?.id) || additionalModules.has(armor?.id) || specialistModules.has(armor?.id) || armor?.id === MORPHIS_MODULE) && modulePhase?.effects.filter(item =>
      item.slot === slot && item.name && (item.potential ?? 0) <= talentRank).at(-1);
    return talent && upgrade ? { ...talent, ...upgrade, name: talent.name, params: { ...talent.params, ...upgrade.params,
      ...(armor?.id === "uniequip_003_chyue" && slot === 0 ? {
        prob: Math.max(talent.params.prob, upgrade.params.prob),
        damage_scale: upgrade.params.damage_scale + (talent.potential > 0 && !upgrade.potential ? 0.05 : 0),
      } : {}) } } : talent;
  }).filter(Boolean);
  const moduleBase = Object.assign({}, ...(modulePhase?.effects ?? [])
    .filter(item => item.slot == null || item.slot === -1).map(item => item.params));
  const panel = { ...state.panel };
  const rawMods = [];
  const raw = (key, stage, value, name, url) => {
    if (!key || !stage || !Number.isFinite(value) || value === 0) return;
    rawMods.push(modifier(key, stage, value, name, url));
  };
  const trust = numberInput(config.trust, 0, 0, 100);
  for (const [key, value] of Object.entries(op.trust)) raw(key, "add", value * trust / 100, "信赖加成", op.source);
  for (const rank of op.potentials.slice(0, talentRank)) {
    for (const item of rank.params?.attributeModifiers ?? []) {
      raw(rawModifierKeys[item.attributeType], rawStage[item.formulaItem], item.value, "潜能", op.source);
    }
  }
  for (const [key, value] of Object.entries(modulePhase?.stats ?? {})) raw(moduleKeys[key], "add", value, armor.name, armor.source);
  const cultivate = db.cultivation[integerInput(config.cultivate, 0, 0, db.cultivation.length - 1)];
  for (const [key, value] of Object.entries({ atk: cultivate?.atk, hp: cultivate?.hp, def: cultivate?.defense })) {
    raw(key, "rate", value, "实际持有养成", SEASON_RECORD);
  }
  const measuredFrames = {
    normal: integerInput(config.normalFrames, 0, 0, 3600),
    skill: integerInput(config.skillFrames, 0, 0, 3600),
  };
  const messages = [...bonds.warnings];
  if (bonds.stackApplied) {
    messages.push("使用阵容叠层快照，时间轴从结算层数开始", ...bonds.stacks.warnings);
    if (bonds.stacks.uncertain.size) messages.push("部分盟约的本轮上限待确认，伤害使用当前已计入层数");
  }
  if (!profile.reviewed && profile.mode === "attack") messages.push("普攻为分支基线，专属天赋或额外触发未校验");
  if (profile.mode === "complex") messages.push("该分支需独立建模，目前保留面板和技能资料");
  if (op.candidate) messages.push("自选候选按阵营与槽位推导，需要在游戏中确认持有、盟约和模组");
  if (armorId && !modulePhase) messages.push("所选模组或等级缺少可用数据");
  if (!canModelModule(armor, gearRank)) messages.push("所选模组仅计入面板属性，专属效果尚未校验");
  if (gearRank !== state.moduleLevel && armor) messages.push("理论配置 · 模组等级与赛季预设不同");
  if (trust > 0 || talentRank > 0) messages.push("理论配置 · 额外信赖或潜能");
  if (assumptions.defDown || assumptions.resDown || assumptions.defDownRate || assumptions.resDownRate ||
      assumptions.atkFlat || assumptions.atkRate || assumptions.atkFinalAdd || assumptions.atkFactor !== 1 ||
      assumptions.aspdAdd || assumptions.damageFactor !== 1 || assumptions.speedScale !== 1) messages.push("已应用用户指定的修饰");
  if (enemyRecord?.scope === "template-base") {
    messages.push("敌人使用图鉴基础面板，实战词缀和关卡修正由用户配置");
  }
  if (enemy.boss) messages.push("领袖使用当前选定抗性，阶段减伤、护盾与相性需另行指定");
  if (skill.assumed) messages.push(skill.assumed);
  if (skill.canOvercharge && assumptions.chargedSkill) messages.push("蓄力场景按双倍技力开技");
  if (profile.code === "angel" && armor?.id === "uniequip_003_angel" && gearRank >= 2)
    messages.push("静态值按已叠满物理穿透估算，时间轴逐击叠层和超时清空");
  if (profile.code === MORPHIS_CODE) messages.push("卡尔顿按接敌上限估算，时间轴只模拟已配置的受击量及固定站位");
  if (profile.code === "oblvns")
    messages.push("音符以配置的阻挡状态发射，命中和同时在场音符数采用场景估算");
  if (profile.code === "chyue" && !source)
    messages.push("静态止戈采用持续接敌下的标记覆盖率");
  if (profile.code === "hsgma2" && armor && assumptions.incomingEvery > 0 && source?.id !== "skchr_hsgma2_1")
    messages.push("无迹受击附伤在时间轴计入");
  if (profile.code === "fartth") messages.push("凝神的静态普攻取指定快照时刻，时间轴按最近受伤时间更新");
  if (enemy.weight == null && ["irene", "ju", "heyak"].includes(profile.code))
    messages.push("未指定敌方重量，暂不计重量相关的浮空和倍率");
  if (profile.code === "veen") messages.push("普攻与技能使用固定持续接敌场景的逐帧模拟，弹射假设目标相邻");
  if (profile.code === "ebnhlz" && assumptions.initialEnergy > 0 && skill.trap)
    messages.push("静态首轮采用填写的存能。持续接敌下后续各轮使用零存能，时间轴按实际储存更新");
  if (profile.code === "aglna2" && enemy.weight == null) messages.push("未提供重量，附伤按较重目标倍率估算");
  if (profile.code === "leizi2") messages.push("常态输出来自明断落雷。静态值按稳定频率估算，时间轴按地块计数");
  if (profile.code === "blaze2" && assumptions.burnBreakAt >= 0) messages.push("指定的外部灼燃爆发仅在时间轴触发");
  if (measuredFrames.normal || measuredFrames.skill) messages.push("当前配置使用填写的实测攻击循环帧");
  if (profile.code === "archet" && source?.recovery === "INCREASE_WHEN_ATTACK")
    messages.push("静态充能合计攻击回复和兰登战术平均回复，时间轴按天赋实际间隔处理");
  if (profile.code === "wisdel" || ["skchr_morphs_3", "skchr_leizi2_3"].includes(source?.id)) {
    if (geometry.invalid) messages.push("站位格式或坐标数量与敌人数不符，已使用所选站位预设");
    if (enemy.targets > 1) messages.push(geometry.positions ? "溅射使用所填固定坐标及索敌顺序" :
      geometry.cluster ? "溅射采用完全聚团预设" : "溅射采用完全散开预设");
    if (source?.id === "skchr_wisdel_2") messages.push("过载静态取四次独立等概率落点的期望；时间轴按随机种子逐发结算，余震间隔可配置");
  }
  if (amplifiers.saria || amplifiers.silver)
    messages.push("增幅技能静态值按快照覆盖计算；时间轴按各自开技和命中时间估算");
  if ((assumptions.sariaLevel && !amplifiers.saria) || (assumptions.silverState && !amplifiers.silver))
    messages.push("当前干员或资料无法启用对应的友方增幅。选择其他受益干员并使用内置赛季资料");
  if (profile.code === "oxi") messages.push("持续接敌为基准；时间轴逐步结算怒火与灼燃，足迹地块另计");
  if (profile.code === "logos" && (enemy.targets > 1 || armor?.id === "uniequip_002_logos"))
    messages.push("语汇演化采用范围内等概率目标，凋亡联动在时间轴按损伤状态结算");
  if (profile.code === "mlynar" && assumptions.incomingEvery > 0)
    messages.push("玛恩纳的静态值只计主动攻击，受击反伤由时间轴处理");
  if (source?.id === "skchr_chen3_3" && enemyRecord?.scope === "season-boss-base")
    messages.push("剑气采用图鉴常规血量或所填覆盖值，领袖的活动血池单独用于击倒模拟");
  if (profile.code === "pallas" && source?.id === "skchr_pallas_3") messages.push("帕拉斯按身前无受益干员且血量满足天赋估算");
  if (assumptions.covenantSummons && bonds.view.lethaniaShip?.active) messages.push("乐部及小节按战场有空位和始终可接敌估算");
  if (bonds.view.arcaneShip?.active && bonds.view.arcaneShip.phaseCount >= 3) messages.push("奥术的叠减抗与命中次数随时间变化");
  for (const bond of Object.values(bonds.view)) {
    if (!bond.active || !bondIds.has(bond.id) || !attackThresholdNotes[bond.id]) continue;
    if (bond.phaseCount >= 6 || bond.id === "egirShip" || bond.id === "sargonShip") messages.push(attackThresholdNotes[bond.id]);
  }
  if (equipment.some(item => dynamicEquipmentIds.has(item.trapId))) messages.push("装备的概率或叠层效果按所选战斗假设结算");
  if (env.strategy && !extraStrategies.has(env.strategy) && !(bonds.stackApplied && env.strategy === "band_takecare")) messages.push("所选策略仅登记规则，战前或场地效果需反映在输入中");
  if (!source && config.skill !== "none") messages.push("该状态没有可用的所选技能");
  const ranked = profile.reviewed && !op.userImported && !messages.length;
  return {
    db, config, env, op, stateKey, state, source, skill, armor, modulePhase, moduleBase, equipment,
    talents, panel, rawMods, bondIds, bonds, enemy, assumptions, profile, measuredFrames, messages, ranked,
    amplifiers, splashGeometry: geometry,
  };
}

export function combatRuntime(data = {}) {
  return {
    casts: 0, attacks: 0, kills: 0, skillKills: 0, deployments: 1, resHits: 0,
    offAt: 0, activeUntil: 0, takenDamage: false, sargonUntil: -1, sargonStacks: 0, kazUntil: -1,
    bondDelta: {}, traitCounters: {}, ...data,
  };
}

function addTalentModifiers(ctx, fx, model, mod) {
  const { code } = ctx.profile;
  const [one, two] = ctx.talents.map(t => t.params);
  const p = one ?? {};
  const q = two ?? {};
  const time = Math.max(0, ctx.time - ctx.assumptions.deployAt);
  const attackCrit = (prob, scale) => {
    if (prob > 0 && scale > 0) fx.crit.push({ prob, scale, label: ctx.talents[0]?.name ?? "天赋" });
  };
  const talent = (key, stage, value, index = 0) => mod(key, stage, value, ctx.talents[index]?.name || "天赋", ctx.op.source);
  const poison = (key, duration, fixed, poisonScale = 1) => {
    if (fixed) fx.dots.push({ key, label: ctx.talents[0]?.name ?? "持续法伤", every: 1,
      duration, cap: 1, fixed: fixed * poisonScale, noSource: true, keepSnapshot: true });
  };
  switch (code) {
    case "ghost": talent("hp", "rate", p.max_hp); break;
    case "frncat": fx.extraHit = p.prob; break;
    case "swllow": talent("aspd", "add", p.attack_speed); attackCrit(p.prob, p.atk_scale); break;
    case "bison": talent("def", "add", p.def); break;
    case "leto": if (ctx.skillActive) talent("aspd", "add", p.attack_speed); break;
    case "meteo": if (p.prob) fx.crit.push({ prob: p.prob, atkRate: p.atk, label: ctx.talents[0].name }); break;
    case "bluep": poison("bluep", p.duration, p.poison_damage, model.poisonScale); break;
    case "bubble": break;
    case "snakek": talent("def", "rate", p.def); break;
    case "astesi": talent("aspd", "add", Math.min(p.max_stack_cnt, Math.floor(time / p.interval)) * p.attack_speed); break;
    case "glassb": talent("aspd", "add", p.attack_speed); talent("def", "scale", p.def); break;
    case "sidero": if (ctx.rt.kills >= p.times) talent("aspd", "add", p.attack_speed); break;
    case "yak": talent("res", "add", p.magic_resistance); break;
    case "skadi": talent("atk", "rate", p.atk); break;
    case "buildr": if (time >= p.interval) talent("hp", "rate", p.max_hp); break;
    case "f12yin": attackCrit(model.critProb ?? p.prob, p.atk_scale); talent("def", "rate", q.def, 1); break;
    case "surtr": fx.pen.res += p.magic_resist_penetrate_fixed ?? 0; break;
    case "gnosis":
      fx.onAttackStatus.push({ kind: "cold", duration: p.cold, prob: 1, perHit: true });
      if (ctx.enemy.status === "cold") fx.frail = Math.max(fx.frail, (p.damage_scale_cold ?? 1) - 1);
      if (ctx.enemy.status === "frozen") fx.frail = Math.max(fx.frail, (p.damage_scale_freeze ?? 1) - 1);
      break;
    case "thorns": poison("thorns", p.duration, p["damage[normal]"]); break;
    case "pallas":
      if (!ctx.assumptions.damageTaken) talent("atk", "rate", Math.max(model.vigor ?? 0, p["peak_performance.atk"] ?? 0));
      if (model.vigor) talent("block", "add", ctx.source.params["attack@block_cnt"]);
      if (model.vigor) talent("def", "rate", ctx.source.params["attack@def"]);
      if (!ctx.assumptions.blocked) fx.atkMultiplier *= 1.2;
      break;
    case "ethan":
      if (model.poison) fx.dots.push(model.poison);
      break;
    case "ulpia": {
      const stacks = Math.min(q.max_stack_cnt ?? 0, ctx.rt.kills);
      talent("hp", "add", stacks * (q.max_hp ?? 0), 1);
      talent("atk", "add", stacks * (q.atk ?? 0), 1);
      break;
    }
    case "skadi2":
      talent("atk", "rate", ctx.assumptions.abyssalAlly ? q["skadi2_t_2[atk][2].atk"] :
        ctx.assumptions.nearbyAllies > 0 ? q["skadi2_t_2[atk][1].atk"] : 0, 1);
      break;

    case "ccast": talent("aspd", "add", p.attack_speed); break;
    case "cguard": case "cpione": talent("atk", "rate", p.atk); break;
    case "cdfend": talent("def", "rate", p.def); break;
    default: break;
  }
}

function addModuleEffects(ctx, fx, mod) {
  if (ctx.modulePhase?.level !== 1) return;
  const id = ctx.armor.id;
  const all = ctx.modulePhase.effects.map(item => item.params);
  const params = Object.assign({}, ...all);
  const from = (key, stage, value) => mod(key, stage, value, ctx.armor.name, ctx.armor.source);
  if (["uniequip_002_swllow", "uniequip_002_bluep"].includes(id) && !ctx.enemy.airborne) from("aspd", "add", params.attack_speed);
  if (id === "uniequip_002_whitew") fx.procs.push({ event: EVENT.HIT, label: ctx.armor.name,
    type: "arts", scale: params.atk_scale_m, derived: true });
  if (["uniequip_002_astesi", "uniequip_003_surtr"].includes(id) && ctx.assumptions.blocked > 0) {
    fx.typeFrail.arts = Math.max(fx.typeFrail.arts ?? 0, (params.damage_scale ?? 1) - 1);
  }
  if (id === "uniequip_002_buildr" && ctx.assumptions.blocked > 0) {
    from("atk", "rate", params.atk);
    from("def", "rate", params.def);
  }
  if (id === "uniequip_002_f12yin" && !ctx.assumptions.damageTaken) from("aspd", "add", params.attack_speed);
}

export function combatFrame(prepared, rt, time, skillActive = false, targetEnemy = prepared.enemy) {
  const ctx = { ...prepared, time, rt, skillActive, enemy: targetEnemy };
  const a = ctx.assumptions;
  let model = skillActive ? { ...ctx.skill } : {};
  if (skillActive && model.second && rt.casts >= 2) model = { ...model, ...model.second };
  if (skillActive && model.repeat && rt.casts >= 2) model = { ...model, ...model.repeat };
  if (model.overloadScale && time - (rt.castAt ?? time) + EPSILON >= model.duration / 2) model.overload = true;
  if (model.script === "slashes" && rt.slashing) Object.assign(model, { atkRate: 0, stop: true, fixedFrames: secondsToFrames(0.4, a.fps) });
  const fx = { mods: [], damageMods: [], defMods: [], resMods: [], pen: { def: a.defPen, res: a.resPen,
    defRate: a.defPenRate, resRate: a.resPenRate }, procs: [], dots: [], crit: [], onAttackStatus: [],
    onDamageStatus: [], spCostTerms: [], skillEndSp: [], typeFrail: {}, typeScales: {}, initialSp: a.allyExtraSp,
    killSp: 0, frail: 0, atkMultiplier: 1, notes: [], weak: false };
  const mod = (key, stage, value, label, url) => {
    if (Number.isFinite(value) && (value !== 0 || stage === "scale")) fx.mods.push(modifier(key, stage, value, label, url));
  };
  for (const [key, stage, value] of [
    ["atk", "add", a.atkFlat], ["atk", "rate", a.atkRate], ["atk", "finalAdd", a.atkFinalAdd],
    ["atk", "scale", a.atkFactor], ["aspd", "add", a.aspdAdd], ["aspd", "scale", a.speedScale],
  ]) if (stage !== "scale" || value !== 1) mod(key, stage, value, "自定义修饰", FORMULAS);
  if (a.damageFactor !== 1) fx.damageMods.push({ value: a.damageFactor, label: "自定义伤害倍率", url: FORMULAS });
  if (a.defDown) fx.defMods.push(modifier("def", "add", -a.defDown, "固定减防", FORMULAS));
  if (a.defDownRate) fx.defMods.push(modifier("def", "rate", -a.defDownRate, "百分比减防", FORMULAS));
  if (a.resDown) fx.resMods.push(modifier("res", "add", -a.resDown, "固定减抗", FORMULAS));
  if (a.resDownRate) fx.resMods.push(modifier("res", "rate", -a.resDownRate, "百分比减抗", FORMULAS));
  if (ctx.enemy.status === "frozen" && !ctx.enemy.frozenImmune) fx.resMods.push(modifier("res", "add", -15, "友方冻结", TERMS));
  if (rt.writerDebuff?.end > time) fx.defMods.push(modifier("def", "scale", rt.writerDebuff.rate, "弱点速记", ctx.op.source));
  if (rt.defDebuff?.end > time) fx.defMods.push(modifier("def", "add", rt.defDebuff.amount, "高爆弹头", ctx.op.source));
  if (rt.resDebuff?.end > time) fx.resMods.push(modifier("res", "scale", rt.resDebuff.rate, "点燃", ctx.op.source));
  if (rt.frailUntil > time) fx.frail = Math.max(fx.frail, rt.incomingFrail ?? 0);
  if (ctx.enemy.elementKind === "burn") fx.resMods.push(modifier("res", "add", -20, "灼燃爆发", TERMS));
  addTalentModifiers(ctx, fx, model, mod);
  priorityEffects(ctx, fx, model, mod);
  outputEffects(ctx, fx, model, mod);
  additionalEffects(ctx, fx, model, mod);
  specialistEffects(ctx, fx, model, mod);
  morphisEffects(ctx, fx, model);
  regulationEffects(ctx, fx, model, mod);
  addModuleEffects(ctx, fx, mod);
  seasonModifiers(ctx, fx);
  if (skillActive) {
    const from = (key, stage, value) => mod(key, stage, value, ctx.source?.name || "技能", ctx.op.source);
    from("atk", "rate", model.atkRate);
    from("atk", "rate", Math.min(model.onAttackCap ?? 0, rt.skillAttacks ?? 0) * (model.onAttackAtk ?? 0));
    from("res", "rate", model.resRate);
    from("res", "add", model.resFlat);
    from("def", "rate", model.defRate);
    from("hp", "rate", model.hpRate);
    from("hp", "add", model.hpFlat);
    from("aspd", "add", (model.aspd ?? 0) +
      Math.min(model.repeatCap ?? 0, Math.max(0, rt.casts - 1)) * (model.repeatAspd ?? 0) +
      Math.min(model.onAttackCap ?? 0, rt.skillAttacks ?? 0) * (model.onAttackAspd ?? 0));
    from("interval", "add", model.intervalFlat);
    from("interval", "rate", model.intervalRate);
    from("interval", "scale", model.intervalScale);
    from("block", "add", model.block);
    if (model.hitStatus) fx.onAttackStatus.push(model.hitStatus);
    if (model.onHitTrue) fx.procs.push({ event: EVENT.HIT, label: "未照耀的荣光 · 真实附伤",
      type: "true", scale: model.onHitTrue, derived: true, beforeHit: true });
  }
  const result = {};
  for (const [key, base] of Object.entries(ctx.panel)) {
    const limits = key === "aspd" ? [20, Infinity] : key === "res" ? [0, 100] : key === "hp" ? [1, Infinity] : [0, Infinity];
    result[key] = attribute(base, [...ctx.rawMods, ...fx.mods].filter(item => item.key === key), ...limits);
  }
  const timing = attackTiming(result.interval, result.aspd, {
    fps: a.fps, fixedFrames: model.fixedFrames,
    measuredFrames: (skillActive ? ctx.measuredFrames.skill : ctx.measuredFrames.normal),
  });
  const type = model.type ?? ctx.profile.type;
  let isAttack = !model.stop && (model.attack || ctx.profile.enabled);
  if (model.groundOnly && ctx.enemy.airborne) isAttack = false;
  if (model.eliteOnly && !(ctx.enemy.elite || ctx.enemy.boss)) isAttack = false;
  if (ctx.enemy.airborne && !model.airborneAttack && !(ctx.profile.code === "clemnt" && a.blocked > 0) && !(model.lion && a.blocked > 0) &&
      (ctx.profile.code === "wisdel" || ctx.op.position === "MELEE" && !["lord", "skywalker"].includes(ctx.op.branchId))) isAttack = false;
  const specs = { hits: (ctx.assumptions.blocked > 0 ? model.hitsBlocked : null) ?? model.hits ?? ctx.profile.hits,
    targets: model.targets ?? ctx.profile.targets, mainHits: model.mainHits, type,
    scale: (model.scale ?? 1) * fx.atkMultiplier, weak: fx.weak, enabled: isAttack };
  if (ctx.op.branchId === "lord" && !model.rangedFull && ctx.enemy.distance > 1) specs.scale *= 0.8;
  if (model.loneScale && targetLimit(specs.targets, result.block, ctx.enemy, a) === 1) specs.scale *= model.loneScale;
  const amps = amplifierRows(ctx, rt.targetIndex ?? 0);
  fx.amplifiers = amps;
  const damageEffects = damageWithAmplifiers({ defMods: fx.defMods, resMods: fx.resMods, defPen: fx.pen.def, resPen: fx.pen.res,
    defPenRate: fx.pen.defRate, resPenRate: fx.pen.resRate, damageScales: fx.damageMods.map(m => m.value),
    frail: fx.frail, typeFrail: fx.typeFrail, typeScales: fx.typeScales }, amps);
  const cost = Math.max(0, ctx.source?.spCost ?? 0);
  const min = Math.min(cost, Math.max(1, ...fx.spCostTerms.map(term => term.minimum)));
  const adjustedCost = (fx.chargeRequired ?? 1) *
    Math.max(min, Math.ceil(cost * fx.spCostTerms.reduce((product, term) => product * term.factor, 1) - 1e-9));
  return { attrs: result, interval: timing.seconds, timing, fx, specs, enemy: ctx.enemy, model, damageEffects, rawMods: ctx.rawMods,
    adjustedCost, source: ctx.source, op: ctx.op, assumption: a, ctx };
}

export function targetLimit(value, block, enemy, assumptions) {
  const maximum = value === "all" ? enemy.targets : value === "blocked" ? Math.max(1, Math.min(assumptions.blocked, block)) :
    value === "strictly-blocked" ? Math.min(assumptions.blocked, block) : value ?? 1;
  return Math.min(enemy.targets, maximum);
}

export function packetsForAttack(frame, options = {}) {
  const { specs, attrs, model, fx, op } = frame;
  const directCount = (options.groundOnly ?? model.groundOnly) && frame.enemy.airborne ? 0 :
    targetLimit(options.targets ?? specs.targets, attrs.block, frame.enemy, frame.assumption);
  const count = splashKind(frame, options) && directCount > 0 ? frame.enemy.targets : directCount;
  const packet = {
    type: options.type ?? specs.type, atk: options.atk ?? attrs.atk, scale: options.scale == null ? specs.scale : options.scale * (options.applyAtkMultiplier ? fx.atkMultiplier : 1),
    weak: specs.weak && !options.precomputed && !options.noSource, noCrit: !!options.precomputed || !!options.noSource, burnWave: !!options.burnWave,
    fixed: options.fixed,
    currentHpRatio: options.currentHpRatio, marksLogos: frame.ctx.profile.code === "logos" && !options.nonAttack,
    label: options.label ?? (frame.ctx.skillActive ? frame.source?.name ?? "技能" : "普通攻击"),
    source: options.source ?? op.name, guaranteedCrit: options.guaranteedCrit ?? model.guaranteedCrit,
    nonAttack: !!options.nonAttack, derived: !!options.derived,
    injuryRatio: options.injuryRatio ?? (options.nonAttack ? undefined : model.injuryRatio),
    injuryKind: options.injuryKind ?? (options.nonAttack ? undefined : model.injuryKind),
  };
  packet.noSource = !!options.noSource;
  const hits = options.hits ?? specs.hits;
  return { packet, count, directCount, hits, mainHits: Math.max(hits, specs.mainHits ?? 0),
    extraHit: options.nonAttack ? 0 : fx.extraHit ?? 0 };
}

export function attackPacketsForTarget(frame, description, options, order, centers, count = description.count) {
  const hits = frame.model.degenBlockedHits && order < frame.assumption.blocked ? frame.model.degenBlockedHits :
    order === 0 ? description.mainHits : description.hits;
  const drones = options.nonAttack ? 0 : frame.model.droneUnits ?? 0;
  const individualHits = drones > 0 && order === 0 ? hits * (drones - count + 1) : hits;
  if (frame.model.writerCycle && !options.nonAttack) return Array.from({ length: hits }, (_, index) =>
    index === 0 ? description.packet : { ...description.packet, label: "点题 · 持续伤害", derived: true, nonAttack: true, noCrit: true });
  if (frame.model.sideScale && frame.ctx.profile.code === "mantra" && order > 0 && !options.nonAttack)
    return [{ ...description.packet, scale: frame.model.sideScale * frame.fx.atkMultiplier }];
  const packet = order === 0 && frame.model.firstTargetScale && !options.nonAttack ?
    { ...description.packet, scale: frame.model.firstTargetScale * frame.fx.atkMultiplier } : description.packet;
  return specialistPackets(frame, packet, options, individualHits) ??
    priorityPackets(frame, packet, options, order, count, individualHits, centers);
}

export function packetResults(frame, packet, random) {
  const effects = packet.noSource ? targetDamageEffects(frame.damageEffects) : frame.damageEffects;
  const base = { ...packet };
  if (frame.fx.airbornePower && frame.enemy.airborne && !packet.derived && !packet.noSource)
    base.scale = (base.scale ?? 1) * frame.fx.airbornePower;
  if (frame.fx.kaltonBlockedPower && !packet.noSource && !packet.nonAttack && !packet.derived)
    base.scale = (base.scale ?? 1) * frame.fx.kaltonBlockedPower;
  if (packet.currentHpRatio) {
    const hp = frame.enemy.ordinaryHp ?? frame.enemy.remainingHp ?? frame.enemy.hp;
    base.fixed = Math.max(packet.atk * packet.scale, hp * packet.currentHpRatio);
    base.scale = 1;
  }
  if (packet.burnWave && frame.enemy.elementKind === "burn") base.type = "element";
  if (base.type === "arts" || base.weak) base.artsExtraAtk = frame.fx.artsExtraAtk ?? 0;
  if (!random && packet.hitChance != null) base.weight = (base.weight ?? 1) * packet.hitChance;
  const crits = base.type === "injury" || packet.noSource || packet.noCrit ? [] : [...frame.fx.crit];
  const clem = frame.ctx.profile.code === "clemnt" && base.type === "physical" && !packet.noSource && !packet.noCrit ?
    frame.ctx.talents[0]?.params : null;
  if (clem?.prob_normal) {
    const reduced = attribute(frame.enemy.def, effects.defMods) < (frame.enemy.initialDef ?? frame.enemy.def);
    crits.push({ prob: reduced ? clem.prob_special : clem.prob_normal, scale: clem.t1_atk_scale });
  }
  let cases = degenDamageCases(frame, base, random);
  const power = frame.fx.controlledPower;
  if (power && !packet.noSource && !packet.nonAttack && !packet.derived) {
    const controlled = frame.enemy.bound || ["stun", "bind"].includes(frame.enemy.status);
    const probability = controlled ? 1 : random || frame.enemy.stunImmune ? 0 : power.chance;
    cases = [
      ...(probability < 1 ? [{ ...base, scale: base.scale * power.normal, weight: (base.weight ?? 1) * (1 - probability) }] : []),
      ...(probability > 0 ? [{ ...base, scale: base.scale * power.controlled, weight: (base.weight ?? 1) * probability }] : []),
    ];
  }
  for (const [index, crit] of crits.entries()) {
    const prob = base.guaranteedCrit && index === 0 && frame.fx.guaranteedOpCrit ? 1 : bound(crit.prob, 0, 1);
    const enhance = p => ({ ...p, scale: (p.scale ?? 1) * (crit.scale ?? 1),
      atk: crit.atkRate ? p.atk + frame.ctx.panel.atk * crit.atkRate : p.atk });
    cases = cases.flatMap(p => random ? [random() < prob ? enhance(p) : p] : [
      ...(prob < 1 ? [{ ...p, weight: (p.weight ?? 1) * (1 - prob) }] : []),
      ...(prob > 0 ? [{ ...enhance(p), weight: (p.weight ?? 1) * prob }] : []),
    ]);
  }
  const penetration = frame.fx.airbornePen;
  if (penetration && base.type === "physical" && !base.noSource && !base.derived) {
    const probability = frame.enemy.airborne ? 1 : penetration.prob;
    cases = cases.flatMap(p => random ? [random() < probability ? { ...p, armorPierced: true } : p] : [
      ...(probability < 1 ? [{ ...p, weight: (p.weight ?? 1) * (1 - probability) }] : []),
      ...(probability > 0 ? [{ ...p, armorPierced: true, weight: (p.weight ?? 1) * probability }] : []),
    ]);
  }
  const mark = !packet.noSource && !packet.derived && base.type === "physical" ? frame.fx.chongMark : null;
  if (mark) {
    const marked = chongMarkProbability(frame);
    const chance = packet.chongLift ? chongCanLift(frame) ? marked : 0 : marked;
    cases = cases.flatMap(p => [
      ...(!packet.chongLift && chance < 1 ? [{ ...p, weight: (p.weight ?? 1) * (1 - chance) }] : []),
      ...(chance > 0 ? [{ ...p, chongMarked: true, weight: (p.weight ?? 1) * chance }] : []),
    ]);
  }
  return cases.map(packetCase => {
    const extraPen = (packetCase.armorPierced ? penetration.amount : 0) + (packetCase.degenPen ?? 0);
    const applied = extraPen ? { ...effects, defPenRate: (effects.defPenRate ?? 0) + extraPen } : effects;
    const damageEffects = packetCase.chongMarked ? { ...applied,
      damageScales: [...(applied.damageScales ?? []), mark.damage_scale] } : applied;
    const result = damagePacket(packetCase, frame.enemy, damageEffects);
    return { ...result, weight: packetCase.weight ?? 1, degenProc: !!packetCase.degenProc };
  });
}
