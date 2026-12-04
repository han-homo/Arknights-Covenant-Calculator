import { bound, integerInput, modifier, EVENT } from "./rules.mjs";
import { calculateStackPlan } from "./stack-plan.mjs";
import { stackPoint } from "./stack-traits.mjs";

export const SEASON_RECORD = "https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录";
export const covenantCoverage = Object.freeze({
  yanShip: ["部分", "六人时按攻击力计随机损伤；时间轴按新版全场恢复速度结算，损伤种类采用等概率"],
  sargonShip: ["部分", "本干员开技的攻速叠层与指定流沙接触；队友开技用初始预设次数表示"],
  victoriaShip: ["输出规则", "携带装备的伤害倍率与 6 人攻击力；抽取装备由玩家指定"],
  kjeragShip: ["部分", "寒风与寒冷／冻结增伤；耶拉替换为独立的雪山巨人接敌估算"],
  egirShip: ["部分", "生命上限与手动输入的吞噬攻击值；站位和复活待校验"],
  siracusaShip: ["部分", "部署期攻速、隐匿期概率真伤；裁度改为两种异常触发范围真伤"],
  kazimierzShip: ["部分", "部署叠攻、开技／部署真伤与策略替换；倒地召援待校验"],
  ursusShip: ["部分", "攻、血、个人击倒的临时层与阻挡法伤；受伤转移未计算"],
  iberiaShip: ["部分", "持续法术流失、叠层和相邻弹射；多单位触发与走位仍为估算"],
  lethaniaShip: ["部分", "攻加及可选小节／乐部召唤；场地寻路与存活为假设"],
  preciShip: ["输出规则", "独立校验 2 人攻加与 3 人穿透及远程覆盖"],
  swiftShip: ["输出规则", "技能结束后分别按基础与 40 层概率结算技力"],
  skillfulShip: ["输出规则", "攻速与 40 层覆盖，对非成员手动指定 4／8 格相邻"],
  steadShip: ["部分", "生命与单人受击反伤、脆弱；团队分伤待校验"],
  deputShip: ["部分", "防御力；再部署与整备加层记录在库中"],
  visiShip: ["整备登记", "经济效果，参与激活条件与阵容统计"],
  miraShip: ["整备登记", "刷新效果，参与激活条件与阵容统计"],
  investShip: ["整备登记", "获得类特质倍数，参与激活条件与阵容统计"],
  raidShip: ["部分", "50 层全队攻速；迁移后的攻、血按开关处理"],
  indomShip: ["部分", "重新部署与全场技力仅登记；未运行全队伤亡"],
  maniShip: ["输出规则", "已有核心的激活计数与调和成员适用条件"],
  emptyShip: ["输出规则", "协防成员的初始与精锐输出倍率；防守侧减伤登记"],
  soloShip: ["输出规则", "仅有一个不同名干员时攻、血和初始技力"],
  suntShip: ["输出规则", "分别计算 2／5 名精锐与技能耗能"],
  docShip: ["辅助登记", "恢复及庇护；不增加直接伤害"],
  arcaneShip: ["部分", "法术附伤与时间轴叠法抗减益；隐匿相关索敌待校验"],
});
const uniqueMembers = (units) => new Set(units.map(unit => unit.charId)).size;

export function equippedOperator(op, stateKey, selection, db) {
  const state = op.states[stateKey];
  const list = selection.map(id => db.equipment.find(item => item.id === id)).filter(item => item && !item.consumable);
  const merged = [];
  for (const item of list) {
    const use = merged.findIndex(existing => existing.fuseWith === item.id || existing.id === item.id && existing.upgrade);
    const fused = use < 0 ? null : db.equipment.find(row => row.id === (merged[use].id === item.id ? item.upgrade : merged[use].fuseResult));
    if (fused) merged.splice(use, 1, fused);
    else merged.push(item);
  }
  return merged.slice(0, state.slots);
}

export function associatedBonds(state, equipment) {
  const ids = [...state.bonds];
  if (equipment.some(item => item.copiesEquipmentBonds)) {
    for (const item of equipment) if (item.grantsBond) ids.push(item.grantsBond);
  }
  return new Set(ids);
}

export function resolveBonds(db, env, lead, { stackPreview = false, boardPreview = false } = {}) {
  const chosen = env.bonds ?? {};
  const mode = db.modes.find(row => row.id === env.difficulty);
  const banned = id => !!mode && (mode.inactiveBonds.includes(id) ||
    (mode.activeBonds.length && !mode.activeBonds.includes(id)));
  const units = [];
  const stackApplied = !!env.stackPlan?.apply;
  const useBoard = !!env.stackPlan?.boardOnly;
  const layout = row => !row.bench && (!useBoard || stackPoint(row.stackPos));
  if (env.bondMode === "lineup" || stackApplied || stackPreview || boardPreview) {
    let includedLead = false;
    const add = (op, stateKey, ids, equipment, input, index, isLead) => {
      const record = op.states[stateKey];
      units.push({ id: op.id, charId: op.charId, name: op.name, tier: op.tier, state: stateKey, record,
        bench: !!input?.bench, ids, equipment, input, key: index ?? "lead", index, isLead });
    };
    for (const [index, row] of (env.lineup ?? []).entries()) {
      const op = db.operators.find(item => item.id === row.operator);
      const state = op?.states[row.state];
      if (!state) continue;
      const isLead = !includedLead && lead && layout(row) && op.id === lead.op.id && row.state === lead.stateKey;
      const equipment = !useBoard && isLead && lead.equipment ? lead.equipment : equippedOperator(op, row.state, row.equipment ?? [], db);
      const ids = !useBoard && isLead ? lead.bondIds : associatedBonds(state, equipment);
      add(op, row.state, ids, equipment, row, index, isLead);
      if (isLead) includedLead = true;
    }
    if (lead && !includedLead && !useBoard)
      add(lead.op, lead.stateKey, lead.bondIds, lead.equipment ?? [], env.stackPlan?.lead, null, true);
  }
  const placed = useBoard ? units.filter(unit => unit.bench || layout(unit.input)) : units;
  const board = placed.filter(unit => !unit.bench);
  const useLineup = env.bondMode === "lineup";
  const elite = useLineup ? board.filter(unit => unit.state === "elite").length :
    integerInput(chosen.suntShip?.count, 0);
  const harmony = !banned("maniShip") && (useLineup ?
    board.some(unit => unit.ids.has("maniShip")) : integerInput(chosen.maniShip?.count, 0) >= 1);
  const view = {};
  for (const bond of db.bonds) {
    const record = chosen[bond.id] ?? {};
    const list = (bond.condition === "BOARD_AND_DECK" ? placed : board).filter(unit => unit.ids.has(bond.id));
    const count = !useLineup ? integerInput(record.count, 0) :
      bond.id === "suntShip" ? elite : uniqueMembers(list);
    let phaseCount = !useLineup ? count : uniqueMembers(list.filter(unit => !unit.bench));
    if (useLineup && bond.id === "docShip") phaseCount = list.length;
    if (useLineup && bond.id === "deputShip") phaseCount = new Set(list.map(unit => unit.charId + "/" + unit.state)).size;
    if (bond.id === "suntShip") phaseCount = elite;
    const harmonyPlus = bond.category === "core" && harmony && count > 0 ? 1 : 0;
    const activation = count + harmonyPlus;
    const permanent = bond.stackable ? integerInput(record.permanent, 0) : 0;
    const temporary = bond.stackable ? integerInput(record.temporary, 0) : 0;
    const active = !banned(bond.id) && (bond.id === "soloShip" ? activation === 1 : activation >= bond.minimum);
    view[bond.id] = { ...bond, count, activation, phaseCount: phaseCount + harmonyPlus, active,
      permanent, temporary, banned: banned(bond.id) };
  }
  const warnings = [];
  if (board.length > 9) warnings.push("阵容超过本期通常部署位，按理论人数处理");
  if (placed.filter(unit => unit.bench).length > 10) warnings.push("当前整备区超过常规容量");
  for (const unit of placed) {
    const op = db.operators.find(row => row.id === unit.id);
    if (op?.category === "backup" && placed.some(other => other.id === op.replacementFor)) {
      warnings.push("同一槽位同时包含参战干员及其原型补位");
      break;
    }
  }
  const strategy = db.strategies?.find(row => row.id === env.strategy && !(row.unavailableModes ?? []).includes(env.difficulty));
  const useMaximum = env.stackPlan?.basis === "maximum";
  const stackCurrent = stackPreview || (stackApplied && !useMaximum) ? calculateStackPlan(view, units, env.stackPlan, strategy) : null;
  const stackMaximum = stackPreview || (stackApplied && useMaximum) ?
    calculateStackPlan(view, units, env.stackPlan, strategy, { maximum: true }) : null;
  const stacks = useMaximum ? stackMaximum : stackCurrent;
  if (stackApplied) for (const [id, levels] of Object.entries(stacks.totals)) Object.assign(view[id], levels);
  return { view, elite, warnings, stackApplied, stacks, stackCurrent, stackMaximum,
    activeCount: Object.values(view).filter(bond => bond.active).length };
}

function bondState(ctx, id) {
  const row = ctx.bonds.view[id];
  if (!row) return { active: false, levels: 0, count: 0, params: {}, applies: false, high: false };
  const applies = row.active && (ctx.bondIds.has(id) ||
    (row.category === "core" && ctx.bonds.view.maniShip?.active && ctx.bondIds.has("maniShip")));
  const levels = row.permanent + row.temporary + (ctx.rt.bondDelta[id] ?? 0);
  return { active: row.active, levels, count: row.phaseCount, high: row.phaseCount >=
    (row.category === "core" ? 6 : 3), applies, row, params: row.effects[0]?.params ?? {} };
}

export function seasonModifiers(ctx, fx) {
  const { rt, env, enemy, stateKey, op, assumptions, skillActive } = ctx;
  const time = Math.max(0, ctx.time - assumptions.deployAt);
  const use = id => bondState(ctx, id);
  const mod = (key, stage, value, label, url = SEASON_RECORD) => {
    if (value && Number.isFinite(value)) fx.mods.push(modifier(key, stage, value, label, url));
  };
  const hurt = (value, label) => {
    if (Number.isFinite(value) && value !== 1) fx.damageMods.push({ value, label, url: SEASON_RECORD });
  };
  const add = (label, type, scale, count = 1, event = EVENT.DAMAGE) => {
    fx.procs.push({ label, type, scale, count, event, derived: true });
  };

  const yan = use("yanShip");
  if (yan.applies) {
    mod("atk", "rate", yan.params.atk_base + yan.params.atk_per_stack * yan.levels, "炎");
    if (yan.high) fx.procs.push({ event: EVENT.ATTACK, label: "炎 · 随机元素损伤",
      type: "injury", injuryKind: "random", scale: yan.params.ex_atk_scale_base, derived: true });
  }
  const sargon = use("sargonShip");
  if (sargon.applies && rt.sargonUntil > ctx.time) {
    mod("aspd", "add", sargon.params.base_attack_speed * rt.sargonStacks, "萨尔贡 · 技能触发");
    if (sargon.high && env.strategy === "band_sargon") {
      const p = ctx.db.strategyBondEffects.bondeffect_sargon[0]?.params;
      mod("atk", "rate", (p?.base_atk ?? 0) * rt.sargonStacks, "沙洲梦魇");
    }
  }
  const victoria = use("victoriaShip");
  if (victoria.applies && ctx.equipment.length) {
    const p = victoria.params;
    hurt(p.base_damage_scale + p.damage_scale_per_stack * victoria.levels, "维多利亚 · 携带装备");
    if (victoria.high) {
      const slots = ctx.equipment.reduce((sum, item) => sum + p.atk_normal_equip +
        (item.quality === "advanced" ? p.atk_golden_equip : 0), 0);
      mod("atk", "rate", slots, "维多利亚 · 6人装备加成");
    }
  }
  const kjerag = use("kjeragShip");
  if (kjerag.applies) {
    hurt(kjerag.params.base_damage_scale, "谢拉格");
    if (enemy.status === "cold" || enemy.status === "frozen") {
      hurt(kjerag.params.base_ex_damage_scale + kjerag.params.ex_damage_scale_per_stack * kjerag.levels,
        "谢拉格 · 寒冷／冻结");
    }
  }
  const egir = use("egirShip");
  if (egir.applies) {
    mod("hp", "rate", egir.params.base_max_hp + egir.params.max_hp_per_stack * egir.levels, "阿戈尔");
    mod("atk", "finalAdd", assumptions.swallowedAtk, "阿戈尔 · 吞噬目标基础攻击力");
  }
  const siracusa = use("siracusaShip");
  if (siracusa.applies) {
    const p = siracusa.params;
    const stealthEnds = p.base_duration + p.duration_per_stack * siracusa.levels;
    if (time < stealthEnds) {
      mod("aspd", "add", p.base_attack_speed + p.attack_speed_per_stack * siracusa.levels, "叙拉古 · 部署增益");
    }
    if (siracusa.high && env.strategy === "band_siracusa") {
      const special = ctx.db.strategyBondEffects.bondeffect_siracusa_2?.[0]?.params;
      if (special) fx.tailor = {
        prob: special.prob, minimum: special.abnormal_buff_count_limit,
        duration: Math.min(special.ab_buff_duration_max, special.ab_buff_duration_base + special.ab_buff_duration_per_stack * siracusa.levels),
        damage: special.damage_value_base + special.damage_value_per_stack * siracusa.levels,
      };
    } else if (siracusa.high && time < stealthEnds + p.end_duration) {
      fx.procs.push({ event: EVENT.ATTACK, label: "叙拉古 · 隐匿真伤", type: "true",
        fixed: p.base_damage + p.damage_per_stack * siracusa.levels, prob: p.prob, derived: true,
        status: { kind: "fear", duration: p.fear, prob: 1 } });
    }
  }
  const kaz = use("kazimierzShip");
  if (kaz.applies) {
    const p = kaz.params;
    mod("atk", "rate", Math.min(p.atk_when_born * assumptions.deployCount,
      p.base_max_atk_when_born + p.max_atk_when_born_per_stack * kaz.levels), "卡西米尔 · 部署次数");
    if (kaz.high) {
      if (env.strategy === "band_kazimier") {
        const special = ctx.db.strategyBondEffects.bondeffect_kazimierz[0]?.params;
        if (assumptions.blocked === 0) add("骑士团长", "true", special.pure_atk_scale, 1, EVENT.HIT);
      } else if (ctx.time < rt.kazUntil) add("卡西米尔 · 部署／开技", "true", p.ex_atk_scale_base, 1, EVENT.HIT);
    }
  }
  const ursus = use("ursusShip");
  if (ursus.applies) {
    mod("atk", "rate", ursus.params.atk_base + ursus.params.atk_per_stack * ursus.levels, "乌萨斯");
    mod("hp", "rate", ursus.params.hp_base + ursus.params.hp_per_stack * ursus.levels, "乌萨斯");
  }
  const iberia = use("iberiaShip");
  if (iberia.applies) {
    const p = iberia.params;
    fx.dots.push({ key: "iberia", label: "伊比利亚 · 法术持续伤害", every: 1,
      duration: p.dot_duration, cap: 10, loss: true, scale: (p.dot_atk_scale_base + p.dot_atk_scale_per_stack * iberia.levels) *
        (iberia.high ? 2 : 1) });
    if (iberia.high && enemy.targets > 1) fx.procs.push({ event: EVENT.DAMAGE, label: "伊比利亚 · 弹射",
      type: "arts", scale: p.atk_scale, prob: p.prob_base, adjacent: true, derived: true });
  }
  const lethania = use("lethaniaShip");
  if (lethania.applies) {
    mod("atk", "rate", lethania.params.atk_base + lethania.params.atk_per_stack * lethania.levels, "莱塔尼亚");
    if (lethania.high && ctx.bondIds.has("lethaniaShip")) {
      mod("aspd", "add", 20 * ((assumptions.orchestra ? 1 : 0) + (rt.orchestras ?? 0)), "莱塔尼亚 · 乐部在场");
    }
  }
  const precise = use("preciShip");
  if (precise.applies || (precise.active && precise.high && op.position !== "MELEE")) {
    const p = precise.params;
    mod("atk", "rate", p.base_atk + p.atk_per_stack * precise.levels, "精准");
    if (precise.high) {
      fx.pen.defRate += p.power_def_penetrate;
      fx.pen.resRate += p.power_magic_resist_penetrate;
      fx.notes.push("精准 · 防御和法抗穿透 " + (p.power_def_penetrate * 100) + "%");
    }
  }
  const agile = use("skillfulShip");
  if (agile.active && (agile.applies || assumptions.agileNear === 1 ||
      (assumptions.agileNear === 2 && agile.levels >= agile.params.power_bond_stack_cnt))) {
    mod("aspd", "add", agile.params.base_attack_speed + agile.levels * agile.params.attack_speed_per_stack, "灵巧");
  }
  const steadfast = use("steadShip");
  if (steadfast.active) mod("hp", "rate", steadfast.params.base_max_hp + steadfast.params.max_hp_per_stack * steadfast.levels, "坚守");
  const assist = use("deputShip");
  if (assist.active) mod("def", "rate", assist.params.base_def + assist.params.def_per_stack * assist.levels, "助力");
  const raid = use("raidShip");
  if (raid.applies && assumptions.raidLanded) {
    mod("atk", "rate", raid.params.base_atk + raid.params.atk_per_stack * raid.levels, "突袭 · 已迁移");
    mod("hp", "rate", raid.params.base_max_hp + raid.params.max_hp_per_stack * raid.levels, "突袭 · 已迁移");
  }
  if (raid.active && raid.levels >= raid.params.power_bond_stack_cnt) mod("aspd", "add", raid.params.power_attack_speed, "突袭 · 50层");
  const cover = use("emptyShip");
  if (cover.applies) hurt(stateKey === "elite" ? cover.params.damage_scale_extra : cover.params.damage_scale_normal, "协防干员");
  const solo = use("soloShip");
  if (solo.applies) {
    mod("atk", "rate", solo.params.atk, "独行");
    mod("hp", "rate", solo.params.max_hp, "独行");
    fx.initialSp += solo.params.sp;
  }
  const virtuoso = use("suntShip");
  if (virtuoso.active && stateKey === "elite") {
    mod("atk", "rate", virtuoso.params.power_atk, "绝技");
    if (virtuoso.count >= virtuoso.params.ex_char_cnt) fx.spCostTerms.push({ factor: virtuoso.params.sp_ratio, minimum: 1, label: "绝技" });
  }
  const arcane = use("arcaneShip");
  if (arcane.applies) add("奥术 · 附加法伤", "arts", arcane.params.atk_base + arcane.params.atk_per_stack * arcane.levels);
  if (arcane.active && arcane.high) {
    const p = arcane.row.effects[1].params;
    fx.arcaneMax = -Math.max(p.magic_res_max_min, p.magic_res_max_base + p.magic_res_max_per_stack * arcane.levels);
    if (rt.resHits) fx.resMods.push(modifier("res", "add", -Math.min(rt.resHits, fx.arcaneMax), "奥术 · 受伤法抗削减", SEASON_RECORD));
  }
  const swift = use("swiftShip");
  if (swift.active) {
    const p = swift.params;
    const prob = bound(p.base_prob + p.prob_per_stack * swift.levels, 0, 1);
    if (swift.applies) fx.skillEndSp.push({ amount: p.normal_sp, prob });
    if (swift.levels >= p.power_bond_stack_cnt) fx.skillEndSp.push({ amount: p.power_sp, prob });
  }
  if (env.strategy === "band_amiya") {
    const active = ctx.bonds.activeCount;
    const rate = active >= 3 ? Math.min(0.4, active / 10 - 0.1) : 0;
    mod("atk", "rate", rate, "众志合一");
    mod("hp", "rate", rate, "众志合一");
  } else if (env.strategy === "band_ioleta" && stateKey === "elite") {
    mod("atk", "rate", 0.1 * ctx.bonds.elite, "统御号令");
    mod("hp", "rate", 0.1 * ctx.bonds.elite, "统御号令");
  } else if (env.strategy === "band_qalaisa") {
    mod("atk", "rate", 0.2 * Math.min(10, assumptions.allyDefeats), "食腐之蝶");
  } else if (env.strategy === "band_weakness") {
    fx.weak = true;
    if (stateKey === "elite") {
      mod("atk", "rate", 0.16, "以己之长");
      mod("aspd", "add", 16, "以己之长");
    }
  }
  applyEquipment(ctx, fx, mod, hurt, add, time, skillActive);
  applyTraits(ctx, fx, mod, time);
}

function applyEquipment(ctx, fx, mod, hurt, add, deployTime, skillActive) {
  const { rt, assumptions, enemy } = ctx;
  const slotAttributes = { atk: ["atk", "rate"], def: ["def", "rate"],
    max_hp: ["hp", "rate"], attack_speed: ["aspd", "add"], magic_resistance: ["res", "add"] };
  for (const item of ctx.equipment) {
    const name = item.name;
    for (const entry of item.effects) {
      const p = entry.params;
      const code = /acarm(\d+)/.exec(p.key || "")?.[1];
      if (p.key === "attr_common_global_buff") {
        for (const [raw, [key, stage]] of Object.entries(slotAttributes)) mod(key, stage, p[raw], name);
      }
      switch (code) {
        case "003": fx.onDamageStatus.push({ kind: "cold", duration: p.cold, prob: p.prob }); break;
        case "024": mod("atk", "rate", p.atk * Math.min(p.atk_buff_cnt, rt.casts), name); break;
        case "042": fx.procs.push({ event: EVENT.DAMAGE, label: name, type: "injury",
          injuryKind: "burn", damageRatio: p.damage_scale, ifType: "arts", derived: true }); break;
        case "044": mod("aspd", "add", p.attack_speed, name); break;
        case "050": mod("sp", "add", p.sp_recovery_per_sec, name); break;
        case "051": fx.initialSp += p.sp_each_person * (1 + assumptions.alliesSameBond); break;
        case "056": mod("hp", "rate", p.max_hp, name); break;
        case "063": if (enemy.distance >= p.radius) hurt(p.damage_scale, name); break;
        case "064": if (p.stun && deployTime < p.duration) fx.onAttackStatus.push({ kind: "stun", duration: p.stun, prob: 1 }); break;
        case "067": fx.weak = true; break;
        case "079":
          mod("atk", "rate", p.atk_per_hammer * assumptions.signedHammerTypes, name);
          if (assumptions.signedHammerTypes === 5) {
            mod("aspd", "add", p.attack_speed, name);
            fx.procs.push({ event: EVENT.DAMAGE, label: name, type: "injury",
              injuryKind: "burn", damageRatio: p.damage_scale, ifType: "arts", derived: true });
          }
          break;
        case "120": hurt(Math.max(1, p.damage_scale + Math.floor(Math.max(0, deployTime - p.interval) / p.ex_interval) * p.damage_scale_minus), name); break;
        case "127": mod("block", "add", p.block_cnt, name); break;
        case "132": if (!rt.takenDamage && !assumptions.damageTaken)
          mod("aspd", "add", p.attack_speed * Math.min(p.atk_speed_layer_max, Math.floor(deployTime)), name);
          break;
        case "133": add(name, "arts", p.atk_scale, p.double_damage ? 2 : 1); break;
        case "134": if (p.sp) fx.killSp += p.sp; break;
        case "137":
          {
            const watch = fx.spCostTerms.find(term => term.label === name);
            if (watch) watch.factor = Math.min(watch.factor, p.sp_cost_scale);
            else fx.spCostTerms.push({ factor: p.sp_cost_scale, minimum: p.sp_cost_min, label: name });
          }
          if (skillActive) mod("aspd", "rate", p.attack_speed, name);
          break;
        case "138":
          mod("block", "add", p.block_cnt_cell * Math.min(p.layer_max, rt.deployments), name);
          mod("atk", "rate", p.atk_cell * Math.min(p.layer_max, rt.deployments), name);
          break;
        case "140":
          if (enemy.status === "palsy") {
            fx.pen.defRate += p.def_penetrate;
            fx.pen.resRate += p.magic_resist_penetrate;
          }
          fx.onDamageStatus.push({ kind: "palsy", duration: Infinity, prob: p.palsy_prob });
          break;
        case "141":
          mod("atk", "rate", p.atk * Math.min(p.max_layer, ctx.bonds.activeCount), name);
          mod("hp", "rate", p.hp * Math.min(p.max_layer, ctx.bonds.activeCount), name);
          break;
        case "144":
          if (["stun", "fear", "frozen", "palsy"].includes(enemy.status)) hurt(p.damage_scale, name);
          break;
        case "147":
          mod("block", "add", p.block_cnt, name);
          mod("hp", "rate", p.hp_cell * assumptions.blocked, name);
          mod("def", "rate", p.def_cell * assumptions.blocked, name);
          break;
        case "149":
          mod("aspd", "add", p.attack_speed * Math.min(p.layer_max, rt.attacks), name);
          if (p.have_splash_damage && rt.attacks >= p.layer_max) fx.procs.push({
            event: EVENT.ATTACK, label: name + " · 溅射", type: "physical", scale: p.atk_scale,
            prob: p.prob, cd: p.splash_cd, aoe: true, derived: true,
          });
          break;
        case "150": fx.crit.push({ prob: p.prob, scale: p.atk_scale, label: name }); break;
        case "153":
          mod("atk", "rate", p.atk * (p.can_double && skillActive ? 2 : 1), name);
          mod("aspd", "add", p.attack_speed * (p.can_double && skillActive ? 2 : 1), name);
          break;
        case "156": add(name, "true", p.atk_scale); break;
        case "158": if (enemy.status === "element" || enemy.elementActive) hurt(p.damage_scale, name); break;
        default: break;
      }
    }
  }
}

function applyTraits(ctx, fx, mod, deployTime) {
  for (const trait of ctx.state.traits) {
    const p = trait.params;
    if (p.key === "act1autochess_gar_eff_chaos") fx.weak = true;
    if (p.key === "act3autochess_gar_effect_firstdamgecold") fx.onDamageStatus.push({
      kind: "cold", duration: p.cold, prob: 1, once: trait.id,
    });
    if (p.key === "act1autochess_gar_eff_attrByBond" ||
        (p.key === "act2autochess_gar_eff_attrByBond_add_onstart" && deployTime < p.duration)) {
      const units = Math.floor(p.bond_id.split(",").reduce((sum, id) => sum + bondState(ctx, id).levels, 0) / p.divide_num);
      const stage = p.duration ? "add" : "rate";
      mod("atk", stage, units * p.atk, "卫戍特质");
      mod("hp", stage, units * p.max_hp, "卫戍特质");
      mod("sp", "add", units * p.sp_recovery_per_sec, "卫戍特质");
      mod("aspd", "add", units * p.attack_speed, "卫戍特质");
    }
    if (p.key === "act3autochess_gar_effect_attrbybond_inrange" && deployTime < p.attr_duration) {
      const units = Math.floor(bondState(ctx, p.bond_id).levels / p.denominator);
      mod("atk", "rate", units * p.atk_base, "卫戍特质");
      mod("aspd", "add", units * p.attack_speed_base, "卫戍特质");
    }
    if (!p.key && p.atk > 1) {
      mod("atk", "scale", p.atk, "卫戍特质");
      mod("hp", "scale", p.max_hp, "卫戍特质");
    }
    if (p.sp && p.garrison_event_key === "gar_event_enemykilled_inrange") fx.killSp += p.sp;
  }
}
