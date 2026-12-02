import { secondsToFrames } from "./rules.mjs";
import { priorityModules, prioritySkill } from "./priority.mjs";
import { expandedModules, expandedOperators, expandedSkill } from "./season-output.mjs";
import { additionalModules, additionalOperators, additionalSkill } from "./extended-output.mjs";

import { specialistModules, specialistOperators, specialistSkill } from "./specialist-output.mjs";

import { MORPHIS_MODULE, morphisSkill } from "./morphis.mjs";

const healBranches = new Set(["physician", "ringhealer", "healer", "wandermedic", "chainhealer", "bard"]);
const artsBranches = new Set(["artsfghter", "corecaster", "splashcaster", "primcaster", "slower",
  "underminer", "incantationmedic", "ritualist", "mystic", "chain", "alchemist", "blessing", "soulcaster"]);
const splashBranches = new Set(["aoesniper", "splashcaster", "reaper", "reaperrange", "stalker", "blastcaster", "bombarder", "spreadshooter"]);
const groupBlockBranches = new Set(["centurion", "crusher", "pusher"]);
const compositionBranches = new Set(["funnel", "tactician", "summoner", "traper", "primguard", "watchman",
  "supportiveranger", "loopshooter", "hunter", "skywalker", "dollkeeper", "chain"]);
const reviewedCharacters = new Set([
  "morphs", "branch", "estell", "ghost", "wildmn", "frncat", "swllow", "jaksel", "frostl", "bison", "leto",
  "meteo", "whitew", "skgoat", "bluep", "bubble", "snakek", "astesi", "glassb", "sidero", "cuttle",
  "yak", "skadi", "buildr", "f12yin", "surtr", "blkkgt", "mlynar", "amgoat", "gnosis",
  "thorns", "logos", "pallas", "ccast", "cguard", "cpione", "cdfend", "ethan", "ulpia", "siege2",
  "skadi2", "monstr", "pepe", "quercu", "slent2", "cathy", "acrbot", "archet", "wisdel", "oxi", "chen3",
]);
const modeledModuleFamilies = new Set([
  "uniequip_002_branch", "uniequip_002_swllow", "uniequip_002_bluep", "uniequip_002_whitew",
  "uniequip_002_astesi", "uniequip_003_surtr", "uniequip_002_buildr",
  "uniequip_002_f12yin", "uniequip_002_blkkgt", "uniequip_002_mlynar",
]);

export function basicProfile(op) {
  const branch = op.branchId;
  const code = op.charId.split("_").at(-1);
  const review = reviewedCharacters.has(code) || expandedOperators.has(code) || additionalOperators.has(code) || specialistOperators.has(code);
  const dormant = branch === "librator" || branch === "phalanx" || code === "skadi2" || code === "monstr";
  const isHeal = !dormant && healBranches.has(branch);
  const complex = compositionBranches.has(branch) && code !== "oxi" && !expandedOperators.has(code) && !specialistOperators.has(code);
  const arts = artsBranches.has(branch) || op.profession === "术师";
  let type = arts ? "arts" : "physical";
  if (dormant) type = branch === "phalanx" ? "arts" : code === "skadi2" || code === "monstr" ? "true" : "physical";
  const enabled = !isHeal && !dormant && !complex;
  if (code === "oxi") type = "arts";
  return {
    code, enabled, mode: isHeal ? "healing" : dormant ? "dormant" : complex ? "complex" : "attack",
    type, scale: 1, hits: branch === "sword" || op.charId === "char_237_gravel" ? 2 : 1,
    targets: splashBranches.has(branch) || branch === "phalanx" ? "all" :
      groupBlockBranches.has(branch) || code === "acrbot" ? "blocked" : 1,
    reviewed: review || isHeal,
  };
}

export function canModelModule(module, level) {
  return !module || module.id === MORPHIS_MODULE || priorityModules.has(module.id) || expandedModules.has(module.id) || additionalModules.has(module.id) || specialistModules.has(module.id) || (level === 1 && modeledModuleFamilies.has(module.id));
}

export function skillProfile(skill) {
  if (!skill) return { kind: "none", duration: 0 };
  const p = skill.params;
  const skillId = skill.id;
  const buffs = {
    kind: "buff", atkRate: p.atk ?? 0, defRate: p.def ?? 0, aspd: p.attack_speed ?? 0,
    hpRate: p.max_hp ?? 0, intervalFlat: p.base_attack_time ?? 0, duration: skill.duration,
  };
  const strike = { ...buffs, kind: "strike", scale: p.atk_scale ?? 1, duration: 0 };
  const passive = { ...buffs, kind: "passive", duration: Math.max(0, skill.duration) };
  const unchanged = { kind: "instant", noDamage: true, duration: 0 };
  const focused = prioritySkill(skill, buffs, strike) ?? expandedSkill(skill, buffs, strike) ?? additionalSkill(skill, buffs, strike) ?? specialistSkill(skill, buffs, strike) ?? morphisSkill(skill, buffs);
  if (focused) return focused;
  if (/^skcom_(?:atk_up|quickattack|magic_rage|def_up)\[\d\]$/.test(skillId)) return buffs;
  if (/^skcom_(?:charge_cost|heal_self)\[\d\]$/.test(skillId)) return unchanged;

  switch (skillId) {
    case "skchr_branch_1": return { ...buffs, needsIncoming: true };
    case "skchr_branch_2": return { ...buffs, targets: "blocked" };
    case "skchr_estell_2": return buffs;
    case "skchr_ghost_2": return { ...buffs, postStun: p.stun };
    case "skchr_wildmn_1": return passive;
    case "skchr_wildmn_2": return buffs;
    case "skchr_frncat_1": return strike;
    case "skchr_frncat_2": return buffs;
    case "skchr_swllow_1": return { ...strike, hits: 2 };
    case "skchr_swllow_2": return { ...buffs, hits: 3 };
    case "skchr_jaksel_1": return strike;
    case "skchr_frostl_1": return strike;
    case "skchr_frostl_2": return buffs;
    case "skchr_bison_2": return { ...buffs, stop: true, defRate: p["bison_s_2[self].def"] };
    case "skchr_leto_2": return { ...buffs, rangedFull: true, targets: p["attack@max_target"] };
    case "skchr_meteo_1": return strike;
    case "skchr_meteo_2": return { ...strike, kind: "instant", debuffDef: p.def, debuffTime: p.duration };
    case "skchr_whitew_1": return { ...buffs, kind: "permanent" };
    case "skchr_whitew_2": return { ...buffs, type: "arts", rangedFull: true, targets: 2 };
    case "skchr_skgoat_2": return { ...buffs, stop: true };
    case "skchr_bluep_1": return { ...strike, targets: 2, poisonScale: p.atk_scale };
    case "skchr_bluep_2": return { ...buffs, targets: 3, mainHits: p["attack@times"] };
    case "skchr_bubble_2": return { ...buffs, stop: true, needsIncoming: true, reflect: p.atk_scale };
    case "skchr_snakek_2": return { ...buffs, stop: true, block: p.block_cnt };
    case "skchr_astesi_1": return buffs;
    case "skchr_astesi_2": return { ...buffs, block: p.block_cnt, targets: "blocked" };
    case "skchr_glassb_1": return buffs;
    case "skchr_glassb_2": return { ...buffs, targets: p["attack@max_target"] };
    case "skchr_sidero_2": return buffs;
    case "skchr_yak_1": return buffs;
    case "skchr_yak_2": return { ...buffs, resRate: p.magic_resistance };
    case "skchr_cuttle_2": return { ...buffs, minEnemyHp: 0.5 };
    case "skchr_skadi_2": return { ...passive, duration: p.duration };
    case "skchr_skadi_3": return buffs;
    case "skchr_buildr_2": return { ...buffs, kind: "doubleStage", second: {
      duration: Infinity, atkRate: p["buildr_s_2[b].atk"], defRate: p["buildr_s_2[b].def"],
    } };
    case "skchr_f12yin_1": return { ...strike, targets: p.max_target };
    case "skchr_f12yin_2": return { ...buffs, kind: "permanent", block: p.block_cnt, targets: "blocked" };
    case "skchr_f12yin_3": return { ...buffs, intervalFlat: 0, intervalRate: p.base_attack_time,
      hits: 2, targets: p["attack@max_target"], critProb: p["talent@prob"] };
    case "skchr_surtr_1": return { ...strike, refundOnKill: true };
    case "skchr_surtr_2": return { ...buffs, targets: p["attack@max_target"], loneScale: p["attack@surtr_s_2[critical].atk_scale"] };
    case "skchr_surtr_3": return { ...buffs, kind: "drain", hpRate: 0, hpFlat: p.max_hp,
      targets: p["attack@max_target"], startAnimation: 0.6,
      drainTick: p.interval, drainPeak: p.hp_ratio, drainRamp: p.duration };
    case "skchr_thorns_3": return { ...buffs, kind: "doubleStage", rangedFull: true, second: {
      duration: Infinity, atkRate: p["thorns_s_3[b].atk"], aspd: p["thorns_s_3[b].attack_speed"],
    } };
    case "skchr_blkkgt_1": return { ...strike, scale: p.atk_scale_s1, hits: 1, targets: p.max_target };
    case "skchr_blkkgt_2": return { ...strike, scale: p.dot_scale, guaranteedCrit: true,
      hitsBlocked: p["blkkgt_s_2[blocked].trig_cnt"], hits: p["blkkgt_s_2[not_blocked].trig_cnt"], targets: p.max_target };
    case "skchr_blkkgt_3": return { ...buffs, kind: "sequence", stop: true, type: "physical", fixedFrames: secondsToFrames(p.d_hit_interval),
      sequence: Array.from({ length: 11 }, (_, index) => ({
        at: (index + 1) * p.d_hit_interval, scale: index === 10 ? p.e_atk_scale_end : p.d_atk_scale,
        guaranteedCrit: index < 10,
      })),
      duration: 11 * p.d_hit_interval, targets: p.max_target };
    case "skchr_mlynar_1": return { ...buffs, attack: true, scale: p["attack@atk_scale"] };
    case "skchr_mlynar_3": return { ...buffs, attack: true, airborneAttack: true, liberatorFactor: p.trait_up,
      scale: p["attack@atk_scale"], targets: p["attack@max_target"], onHitTrue: p.atk_scale,
      killDecay: -p.per_kill_reduce };
    case "skchr_amgoat_1": return { ...buffs, aspd: p["amgoat_s_1[a].attack_speed"],
      repeat: { atkRate: p["amgoat_s_1[b].atk"], aspd: p["amgoat_s_1[b].attack_speed"] } };
    case "skchr_amgoat_2": return { ...strike, scale: p.atk_scale_2, hits: 1, mainHits: 2,
      targets: "all", resDebuffRate: p.magic_resistance, debuffTime: p.duration };
    case "skchr_amgoat_3": return { ...buffs, targets: p["attack@max_target"] };
    case "skchr_gnosis_1": return { ...strike, hits: 2 };
    case "skchr_gnosis_3": return { kind: "unavailable", reason: "冻结持续与结束时结算待核对" };
    case "skchr_logos_3": return { ...buffs, targets: p["attack@max_target"] };
    case "skchr_pallas_1": return { ...strike, hits: 2 };
    case "skchr_pallas_2": return { ...buffs, hitStatus: { kind: "stun", prob: p["attack@buff_prob"], duration: p["attack@stun"] } };
    case "skchr_pallas_3": return { ...buffs, targets: p["attack@max_target"], vigor: p["attack@peak_performance.atk"] };
    case "skchr_ethan_1": return { ...passive, duration: Infinity, poison: {
      key: "ethan", label: skill.name, every: 1, duration: p["attack@duration"], cap: 1,
      fixed: p["attack@poison_damage"], noSource: true, keepSnapshot: true } };
    case "skchr_ethan_2": return buffs;
    case "skchr_ulpia_1": return { ...strike, kind: "instant", targets: p.max_target };
    case "skchr_ulpia_2": return { ...buffs, kind: "permanent", block: p.block_cnt };
    case "skchr_ulpia_3": return { ...buffs, opening: { scale: p.atk_scale, targets: "all", type: "physical", hits: 1 },
      hitStatus: { kind: "stun", duration: p.stun, prob: 1 }, assumed: "船锚到达后按固定目标和持续可攻击估算" };
    case "skchr_skadi2_1": return { ...buffs, stop: true };
    case "skchr_skadi2_2": return { ...buffs, kind: "permanent", atkRate: 0, defRate: 0, stop: true };
    case "skchr_skadi2_3": return { ...buffs, atkRate: 0, stop: true, fixedFrames: secondsToFrames(1),
      tick: { every: 1, scale: p.atk_scale, type: "true", hits: 1, targets: "all", nonAttack: true },
      assumed: "浊心斯卡蒂周围敌人持续在范围内，海嗣重叠由战斗参数指定" };
    case "skchr_monstr_1": return unchanged;
    case "skchr_monstr_2": return { ...buffs, stop: true };
    case "skchr_monstr_3": return { ...buffs, attack: true, type: "true", targets: "blocked", block: p.block_cnt,
      hpRate: 0, hpFlat: p.max_hp, assumed: "重构体已就位，未运行移动和治疗生存逻辑" };
    case "skchr_siege2_1": return { ...strike, scale: 1,
      opening: { scale: p.atk_scale, targets: "all", type: "true", hits: 1, nonAttack: true } };
    case "skchr_siege2_2": return { ...buffs, kind: "permanent", targets: p["attack@max_target"],
      conditionalSp: p.sp_recovery_per_sec };
    case "skchr_siege2_3": return { ...buffs, type: "true", targets: p["attack@max_target"],
      assumed: "只计入维娜本人的攻击，另可输入黄金盟誓的独立伤害" };
    case "skchr_pepe_1": return strike;
    case "skchr_pepe_2": return { ...buffs, repeatAspd: p.attack_speed_extra, repeatCap: p.max_stack_cnt };
    case "skchr_pepe_3": return { ...buffs, onAttackAtk: p["attack@atk"], onAttackCap: p["attack@max_stack_cnt"],
      hitStatus: { kind: "stun", duration: p["attack@stun"], prob: 1 },
      assumed: "佩佩范围内的副目标采用指定目标数量，技能叠层随攻击变化" };
    case "skchr_cathy_1": return { ...passive, duration: Infinity, atkRate: p.s1_atk, defRate: p.s1_def };
    case "skchr_cathy_2": return { ...buffs, stop: true };
    case "skchr_quercu_1": return { ...buffs, kind: "permanent", stop: true };
    case "skchr_quercu_2":
    case "skchr_slent2_1":
    case "skchr_slent2_2":
    case "skchr_slent2_3":
    case "skchr_haruka_1": return { ...buffs, stop: true };
    case "skchr_oxi_1": return { ...strike, type: "arts", groundOnly: true, targets: "all",
      hitStatus: { kind: "fear", prob: 1, duration: p.fear },
      assumed: "以同一命中地块内的目标数估算，灼燃爆发由时间轴结算，足迹和行进路径另计" };
    default: return { kind: "unavailable", reason: "该技能的伤害、触发时序或独立机制尚待核对" };
  }
}
