export const FORMULAS = "https://prts.wiki/w/游戏数据基础";
export const TERMS = "https://prts.wiki/w/术语";
export const FRAME_RULE = "https://prts.wiki/w/作战机制/sandbox#帧对齐机制对攻速的影响";
export const REGULATION_FRAME_RULE = "https://prts.wiki/w/卫戍协议/作战机制/Sandbox#帧率";
export const COMBAT_FPS = 20;
export const TRAINING_FPS = 30;
export const EVENT = Object.freeze({
  DEPLOY: "deploy", ATTACK: "attack", HIT: "hit", DAMAGE: "damage", DEFEAT: "defeat",
  SKILL_START: "skillStart", SKILL_END: "skillEnd", TAKE_HIT: "takeHit", TICK: "tick",
  ENEMY_ENTER: "enemyEnter", ELEMENT_BREAK: "elementBreak",
});
export const DAMAGE_LABELS = Object.freeze({
  physical: "物理", arts: "法术", true: "真实", element: "元素", injury: "元素损伤",
});
export const attributeNames = Object.freeze({
  atk: "攻击力", hp: "生命值", def: "防御力", res: "法术抗性", aspd: "攻速",
  interval: "基础间隔", block: "阻挡数", sp: "自然技力回复", spRatio: "自然技力倍率",
});
export const stageNames = Object.freeze({
  add: "直接加算", rate: "直接乘算", finalAdd: "最终加算", scale: "最终乘算",
});

export const bound = (value, low, high) => Math.min(high, Math.max(low, value));

export function numberInput(value, fallback, min = 0, max = Infinity) {
  if (typeof value !== "number" && typeof value !== "string") return fallback;
  if (typeof value === "string" && !value.trim()) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? bound(number, min, max) : fallback;
}

export function integerInput(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return Math.floor(numberInput(value, fallback, min, max));
}

export function modifier(key, stage, value, label, url = FORMULAS) {
  return { key, stage, value, label, url };
}

export function attribute(base, mods = [], min = 0, max = Infinity) {
  let flat = 0;
  let rate = 0;
  let finalFlat = 0;
  let scale = 1;
  for (const mod of mods) {
    if (mod.stage === "add") flat += mod.value;
    else if (mod.stage === "rate") rate += mod.value;
    else if (mod.stage === "finalAdd") finalFlat += mod.value;
    else if (mod.stage === "scale") scale *= mod.value < 0 ? 1 + mod.value : mod.value;
  }
  return bound(((base + flat) * Math.max(0, 1 + rate) + finalFlat) * scale, min, max);
}

export function secondsToFrames(seconds, fps = COMBAT_FPS) {
  return Math.round(seconds * fps + EPSILON);
}

export function frameTime(seconds, fps = COMBAT_FPS) {
  return secondsToFrames(seconds, fps) / fps;
}

export function frameAtOrAfter(seconds, fps = COMBAT_FPS) {
  return Math.ceil(seconds * fps - EPSILON) / fps;
}

export function attackTiming(base, speed, { minimumSpeed = 20, fixedFrames = 0, measuredFrames = 0, fps = COMBAT_FPS } = {}) {
  const effectiveSpeed = bound(Math.max(speed, minimumSpeed), 10, 600);
  const cooldown = base * 100 / effectiveSpeed;
  const mode = fixedFrames ? "fixed" : measuredFrames ? "measured" : "attackSpeed";
  const frames = Math.max(1, fixedFrames || measuredFrames || secondsToFrames(cooldown, fps));
  return { mode, base, effectiveSpeed, cooldown, frames, fps, seconds: frames / fps, perSecond: fps / frames };
}

export function attackInterval(base, speed, minimumSpeed = 20) {
  return attackTiming(base, speed, { minimumSpeed }).seconds;
}

export function attacksInWindow(duration, firstAttack, everyFrames, fps = COMBAT_FPS) {
  const span = secondsToFrames(duration, fps) - secondsToFrames(firstAttack, fps);
  return span > 0 ? Math.ceil(span / everyFrames) : 0;
}

export function effectiveResistance(base, resistanceMods, flatPen = 0, percentPen = 0, max = Infinity) {
  return Math.max(0, (attribute(base, resistanceMods, 0, max) - Math.max(0, flatPen)) *
    (1 - bound(percentPen, 0, 1)));
}

const attackDamageFloor = 0.05;

function physicalDamage(power, defense) {
  return Math.max(power * attackDamageFloor, power - defense);
}

function resistanceDamage(power, resistance) {
  return Math.max(power * attackDamageFloor, power * (1 - resistance / 100));
}

export function targetDamageEffects({ defMods, resMods, frail, typeFrail, artsTakenScale, supportFrail }) {
  return { defMods, resMods, frail, typeFrail, artsTakenScale, supportFrail };
}

export function damagePacket(packet, enemy, effects = {}) {
  const basePower = Math.max(0, (packet.fixed ?? packet.atk) * (packet.scale ?? 1) + (packet.extraAtk ?? 0));
  const artsPower = Math.max(0, basePower + (packet.artsExtraAtk ?? 0));
  let power = basePower;
  let type = packet.type;
  const defense = effectiveResistance(enemy.def, effects.defMods, effects.defPen, effects.defPenRate);
  const resist = effectiveResistance(enemy.res, effects.resMods, effects.resPen, effects.resPenRate, 100);
  let mitigated;
  if (type === "physical" || type === "arts") {
    const physical = physicalDamage(power, defense);
    const arts = resistanceDamage(artsPower, resist);
    if (packet.weak && physical !== arts) type = physical > arts ? "physical" : "arts";
    if (type === "arts") power = artsPower;
    mitigated = type === "arts" ? arts : physical;
  } else if (type === "element" || type === "injury") {
    mitigated = resistanceDamage(power, type === "element" ? enemy.elementRes : enemy.injuryRes);
  } else if (type === "true") {
    mitigated = power;
  } else {
    throw new RangeError("Unknown packet type: " + type);
  }
  let scale = 1;
  if (type !== "injury" && !packet.loss) {
    for (const rate of effects.damageScales ?? []) scale *= rate;
    scale *= effects.typeScales?.[type] ?? 1;
    if (type === "arts") scale *= effects.artsTakenScale ?? 1;
    const genericFrail = type === "element" ? 0 : Math.max(enemy.frail, effects.frail ?? 0, effects.supportFrail ?? 0);
    scale *= (1 + genericFrail) * (1 + (effects.typeFrail?.[type] ?? 0));
    scale *= 1 - (type === "element" ? enemy.elementReduction : enemy.reduction);
    if (enemy.immune || enemy.immuneType === type) scale = 0;
  }
  return { type, power, defense, resist, mitigated, scale,
    amount: Math.max(0, mitigated * scale * (packet.weight ?? 1)),
    label: packet.label, source: packet.source, derived: !!packet.derived };
}

export function normalizeEnemy(data = {}) {
  return {
    def: numberInput(data.def, 0, 0, Number.MAX_SAFE_INTEGER), res: numberInput(data.res, 0, 0, 100),
    elementRes: numberInput(data.elementRes, 0, 0, 100),
    injuryRes: numberInput(data.injuryRes, 0, 0, 100),
    hp: numberInput(data.hp, 0), ordinaryHp: numberInput(data.ordinaryHp, null), targets: integerInput(data.targets, 1, 1, 24),
    frail: numberInput(data.frail, 0, 0, 10), reduction: numberInput(data.reduction, 0, 0, 1),
    elementReduction: numberInput(data.elementReduction, 0, 0, 1),
    distance: numberInput(data.distance, 2, 0, 30), airborne: !!data.airborne, boss: !!data.boss, elite: !!data.elite, stunImmune: !!data.stunImmune,
    frozenImmune: !!data.frozenImmune, sleepImmune: !!data.sleepImmune, fearImmune: !!data.fearImmune, immune: !!data.immune,
    weight: integerInput(data.weight, null, -10, 100), levitateImmune: !!data.levitateImmune,
    immuneType: Object.hasOwn(DAMAGE_LABELS, data.immuneType) && data.immuneType !== "injury" ? data.immuneType : "",
    status: ["normal", "cold", "frozen", "stun", "fear", "palsy", "tremble", "element", "burn", "dark", "sanity", "slow", "bind"].includes(data.status) ? data.status : "normal",
    elementKind: ["burn", "dark", "sanity"].includes(data.status) ? data.status : null,
    elementActive: ["element", "burn", "dark", "sanity"].includes(data.status),
  };
}

export function normalizeAssumptions(data = {}) {
  const fps = Number(data.fps) === TRAINING_FPS ? TRAINING_FPS : COMBAT_FPS;
  return {
    fps,
    seconds: numberInput(data.seconds, 60, 1, 900),
    snapshot: numberInput(data.snapshot, 0, 0, 900),
    degenFinalDelay: numberInput(data.degenFinalDelay, 0.3, 0.05, 3),
    leiziTiles: integerInput(data.leiziTiles, 1, 1, 40),
    leiziDirections: integerInput(data.leiziDirections, 1, 1, 3),
    leiziCurrentHits: integerInput(data.leiziCurrentHits, 0, 0, 4),
    leiziCurrentRepeats: integerInput(data.leiziCurrentRepeats, 1, 1, 6),
    leiziOpeningStacks: !!data.leiziOpeningStacks,
    aglnaGlideDelay: numberInput(data.aglnaGlideDelay, 0, 0, 1),
    deployAt: numberInput(data.deployAt, 0, 0, 900),
    enterAt: numberInput(data.enterAt, 0, 0, 900),
    firstAttack: numberInput(data.firstAttack, 0, 0, 30),
    hitGap: numberInput(data.hitGap, 0, 0, 1),
    castDelay: numberInput(data.castDelay, 0, 0, 30),
    incomingEvery: numberInput(data.incomingEvery, 0, 0, 900),
    incomingPhysical: data.incomingPhysical !== false,
    repeatEnemy: !!data.repeatEnemy,
    finiteHp: !!data.finiteHp,
    seed: integerInput(data.seed, 17, 0, 0xffffffff),
    blocked: integerInput(data.blocked, 1, 0, 24),
    deployCount: integerInput(data.deployCount, 1, 0, 100),
    swallowedAtk: numberInput(data.swallowedAtk, 0, 0, 1e7),
    alliesSameBond: integerInput(data.alliesSameBond, 0, 0, 30),
    agileNear: integerInput(data.agileNear, 1, 0, 2),
    allyDefeats: integerInput(data.allyDefeats, 0, 0, 30),
    teamCasts: integerInput(data.teamCasts, 0, 0, 25),
    nearbyAllies: integerInput(data.nearbyAllies, 0, 0, 20),
    abyssalAlly: !!data.abyssalAlly,
    summonOverlap: !!data.summonOverlap,
    wisdelSummons: integerInput(data.wisdelSummons, 0, 0, 3),
    sniperAlly: !!data.sniperAlly,
    waveHits: integerInput(data.waveHits, 1, 1, 13),
    covenantSummons: !!data.covenantSummons,
    stillTarget: !!data.stillTarget,
    initialEnergy: integerInput(data.initialEnergy, 0, 0, 9),
    writerAdjacent: !!data.writerAdjacent,
    blazeTerrain: !!data.blazeTerrain,
    burnBreakAt: numberInput(data.burnBreakAt, -1, -1, 900),
    closeLine: !!data.closeLine,
    farLine: !!data.farLine,
    frontRow: !!data.frontRow,
    chargedSkill: !!data.chargedSkill,
    seabornEnemy: !!data.seabornEnemy,
    priorDefeats: integerInput(data.priorDefeats, 0, 0, 100),
    seasonToken: !!data.seasonToken,
    trapHits: integerInput(data.trapHits, 1, 0, 5),
    actorHpRatio: numberInput(data.actorHpRatio, 1, 0, 1),
    targetHpRatio: numberInput(data.targetHpRatio, 1, 0, 1),
    mantraEntrance: !!data.mantraEntrance,
    kaltonContact: integerInput(data.kaltonContact, 1, 0, 7),
    kaltonStarting: integerInput(data.kaltonStarting, 0, 0, 4),
    kaltonWaltz: integerInput(data.kaltonWaltz, 0, 0, 18),
    morphStars: integerInput(data.morphStars, 0, 0, 5),
    morphCluster: !!data.morphCluster,
    splashLayout: ["cluster", "spread"].includes(data.splashLayout) ? data.splashLayout : "default",
    splashPositions: typeof data.splashPositions === "string" ? data.splashPositions.slice(0, 450) : "",
    splashEligible: integerInput(data.splashEligible, 0, 0, 24),
    splashCollision: numberInput(data.splashCollision, 0, 0, 5),
    wisdelPriorMarks: !!data.wisdelPriorMarks,
    sariaLevel: integerInput(data.sariaLevel, 0, 0, 10),
    sariaStart: numberInput(data.sariaStart, 0, 0, 900),
    sariaTargets: integerInput(data.sariaTargets, 0, 0, 24),
    silverState: ["initial", "elite"].includes(data.silverState) ? data.silverState : "",
    silverStart: numberInput(data.silverStart, 0, 0, 900),
    silverFirstHit: numberInput(data.silverFirstHit, 0, 0, 48),
    silverHitFrames: integerInput(data.silverHitFrames, secondsToFrames(1.2, fps), 1, 3600),
    silverTargets: integerInput(data.silverTargets, 0, 0, 24),
    kaltonBlocked: !!data.kaltonBlocked,
    morphIncomingDamage: numberInput(data.morphIncomingDamage, 0, 0, 1e7),
    tailorTypes: integerInput(data.tailorTypes, 0, 0, 8),
    angel2Steal: !!data.angel2Steal,
    angel2Delivery: !!data.angel2Delivery,
    sakikoNotes: integerInput(data.sakikoNotes, 0, 0, 12),
    sakikoOrgan: !!data.sakikoOrgan,
    sakikoFever: !!data.sakikoFever,
    hoshiCloseAt: numberInput(data.hoshiCloseAt, 0, 0, 32),
    hoshiShieldHits: integerInput(data.hoshiShieldHits, 0, 0, 12),
    clemLaunchDelay: numberInput(data.clemLaunchDelay, 1.5, 0, 1.5),
    clemVortexAt: numberInput(data.clemVortexAt, -1, -1, 16),
    allyExtraSp: numberInput(data.allyExtraSp, 0, 0, 100),
    damageTaken: !!data.damageTaken,
    raidLanded: !!data.raidLanded,
    orchestra: !!data.orchestra,
    sandContact: !!data.sandContact,
    signedHammerTypes: integerInput(data.signedHammerTypes, 0, 0, 5),
    atkFlat: numberInput(data.atkFlat, 0, -1e6, 1e6),
    atkRate: numberInput(data.atkRate, 0, -1, 100),
    atkFinalAdd: numberInput(data.atkFinalAdd, 0, -1e6, 1e6),
    atkFactor: numberInput(data.atkFactor, 1, 0, 200),
    aspdAdd: numberInput(data.aspdAdd, 0, -1000, 1000),
    speedScale: numberInput(data.speedScale, 1, 0, 100),
    damageFactor: numberInput(data.damageFactor, 1, 0, 100),
    defDown: numberInput(data.defDown, 0, 0, 1e7),
    resDown: numberInput(data.resDown, 0, 0, 100),
    defDownRate: numberInput(data.defDownRate, 0, 0, 1),
    resDownRate: numberInput(data.resDownRate, 0, 0, 1),
    defPen: numberInput(data.defPen, 0, 0, 1e7),
    resPen: numberInput(data.resPen, 0, 0, 100),
    defPenRate: numberInput(data.defPenRate, 0, 0, 1),
    resPenRate: numberInput(data.resPenRate, 0, 0, 1),
  };
}

export function makeRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let next = Math.imul(value ^ (value >>> 15), value | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export const EPSILON = 1e-8;

export function addDot(target, spec, time, fps = COMBAT_FPS) {
  spec = { ...spec, every: Math.max(1, secondsToFrames(spec.every, fps)) / fps, duration: frameTime(spec.duration, fps) };
  if (!(spec.every > 0 && spec.duration > 0 && spec.cap > 0)) return;
  target.dots = target.dots.filter(dot => dot.end > time + EPSILON || dot.next <= time + EPSILON);
  const matching = target.dots.filter(dot => dot.key === spec.key);
  const oldest = matching.reduce((result, dot) => !result || dot.end < result.end ? dot : result, null);
  const end = time + spec.duration;
  if (matching.length >= spec.cap && oldest) {
    oldest.end = end;
    if (!spec.keepSnapshot) oldest.packet = spec.packet;
  } else {
    target.dots.push({ ...spec, end, next: time + spec.every });
  }
}
