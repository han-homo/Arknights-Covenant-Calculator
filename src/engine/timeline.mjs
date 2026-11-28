import { COMBAT_FPS, EVENT, EPSILON, makeRandom, addDot, bound, attackTiming, secondsToFrames, frameTime, frameAtOrAfter } from "./rules.mjs";
import { procPackets, addBattleLayers, startSupportedBondBuffs, addElement, adjustTargetStatus, targetAt, safeExternalSources } from "./combat-effects.mjs";
import { prepareCombat, combatRuntime, combatFrame, packetResults, packetsForAttack, attackPacketsForTarget } from "./operators.mjs";
import { channelScale, priorityImpacts, wisdelCenters, wisdelShadow } from "./priority.mjs";
import { staticComparison, estimateDuration } from "./static.mjs";

function newTarget(enemy) {
  return { alive: true, remaining: enemy.hp, dots: [], statuses: {}, triggered: new Set(), defReduction: 0,
    resHits: 0, injury: {}, elementUntil: 0, elementKind: null, generation: 0 };
}

function simulate(ctx, collectLog) {
  const a = ctx.assumptions;
  const random = makeRandom(a.seed);
  const rt = combatRuntime({ offAt: a.deployAt });
  const limit = a.seconds;
  const incomingPeriod = a.incomingEvery > 0 ? Math.max(1, secondsToFrames(a.incomingEvery)) / COMBAT_FPS : 0;
  const targets = Array.from({ length: ctx.enemy.targets }, () => newTarget(ctx.enemy));
  const model = ctx.skill;
  const skill = ctx.source;
  const validSkill = skill && model.kind !== "unavailable" && model.kind !== "none";
  const increment = skill?.spIncrement > 0 ? skill.spIncrement : 1;
  const noLimitHp = !a.finiteHp || ctx.enemy.hp <= 0;
  const ext = safeExternalSources(ctx.env.external);
  const queue = [];
  const log = [];
  const breakdown = new Map();
  const summons = new Set();
  const points = [{ t: 0, damage: 0, total: 0, sp: 0 }];
  const stats = { primary: 0, total: 0, injury: 0, casts: 0, kills: 0 };
  const cooldowns = {};
  let now = 0;
  let entered = false;
  let deployed = false;
  let offBoard = false;
  let isActive = false;
  let activeEnd = Infinity;
  let sp = 0;
  let sampledFirstCast = null;
  let firstEnd = null;
  let firstCycleDamage = null;
  let firstCycleEnd = null;
  let castReadyAt = Infinity;
  let readySince = Infinity;
  let nextAttack = Infinity;
  let nextIncoming = Infinity;
  let lockUntil = 0;
  let pendingActivation = false;
  let activeDamageStart = 0;
  let firstActiveDamage = null;
  let firstVolleyDamage = 0;
  let lastIncoming = -Infinity;
  let sandRound = false;
  let ammunition = 0;
  let executing = false;
  const shadow = wisdelShadow(ctx);
  const rage = ctx.profile.code === "oxi" ? ctx.talents[0]?.params : null;
  let lastNormal = -Infinity;
  let shieldBroken = false;
  let shadowCount = 0;
  const mark = (event, note = "", amount = null) => {
    if (collectLog && log.length < 650) log.push({ t: now, frame: secondsToFrames(now), event, note, amount, sp });
  };
  const schedule = (when, task) => {
    if (!Number.isFinite(when)) return;
    when = Math.max(now, frameTime(when));
    if (when > limit + EPSILON) return;
    const index = queue.findIndex(item => item.when > when + EPSILON);
    const entry = { when, task };
    if (index < 0) queue.push(entry);
    else queue.splice(index, 0, entry);
  };
  const frame = (index = 0, active = isActive) => {
    const target = targets[index] ?? targets[0];
    const liveEnemy = targetAt(ctx.enemy, target, now);
    if (ctx.profile.code === "mlynar") liveEnemy.nearbyTargets = targets.filter(enemy => enemy.alive).length;
    return combatFrame(ctx, { ...rt, resHits: target.resHits, resDebuff: target.resDebuff,
      logosMarked: target.logosUntil > now }, now, active, liveEnemy);
  };
  const hasEnemy = () => entered && targets.some(target => target.alive);
  const spLimit = item => (skill?.charges || 1) * item.adjustedCost;
  function gainSp(value, force = false) {
    if (!skill || !(value > 0) || ((!force) && (isActive || pendingActivation)) || offBoard) return;
    const item = frame();
    const old = sp;
    sp = Math.min(spLimit(item), sp + value);
    if (old < item.adjustedCost - EPSILON && sp >= item.adjustedCost - EPSILON) readySince = now;
  }
  function reloadAttack() {
    if (!deployed || offBoard || !hasEnemy() || Number.isFinite(nextAttack)) return;
    const current = frame();
    if (current.specs.enabled || ammunition > 0) nextAttack = frameTime(Math.max(now + a.firstAttack, lockUntil));
  }
  function applyStatus(target, status) {
    if (status.once && target.triggered.has(status.once)) return;
    if (status.prob < 1 && random() >= status.prob) return;
    if (status.once) target.triggered.add(status.once);
    const frozen = adjustTargetStatus(target, status, now, ctx.enemy);
    if (frozen) addBattleLayers(ctx, rt, "frozen");
  }
  function recordHit(result, index, packet, origin) {
    const target = targets[index];
    if (!target.alive || !(result.amount > 0)) return;
    if (result.type === "injury") {
      if (target.elementUntil > now || ctx.enemy.status === "burn") return;
      stats.injury += result.amount;
      const kinds = ["sanity", "water", "burn", "dark", "anger"];
      const kind = packet.injuryKind === "random" ? kinds[Math.floor(random() * kinds.length)] : packet.injuryKind;
      if (kind) {
        const yan = ctx.bonds.view.yanShip;
        const additional = yan?.active && yan.phaseCount >= 6 ? yan.effects[1]?.params ?? {} : {};
        const recovery = 1 + Math.min(additional.ep_break_recover_speed_max ?? 0,
          (additional.ep_break_recover_speed_base ?? 0) + (additional.ep_break_recover_speed_per_stack ?? 0) *
          ((yan?.permanent ?? 0) + (yan?.temporary ?? 0) + (rt.bondDelta.yanShip ?? 0)));
        const info = addElement(target, kind, result.amount, now, ctx.enemy.boss, recovery);
        if (info) {
          mark(EVENT.ELEMENT_BREAK, info.label);
          addBattleLayers(ctx, rt, EVENT.ELEMENT_BREAK);
          if (kind === "sanity") applyStatus(target, { kind: "palsy", duration: Infinity, prob: 1 });
          const elementPacket = { type: "element", noSource: true, derived: true, label: info.label, source: "无来源" };
          if (info.fixed) deal(index, { ...elementPacket, fixed: info.fixed }, "element");
          if (info.tick) {
            const generation = target.generation;
            for (let i = 1; i <= info.duration; i++) schedule(now + i / recovery, () => {
              if (target.generation === generation) deal(index, { ...elementPacket, fixed: info.tick(i) }, "element");
            });
          }
        }
      }
      return;
    }
    const amount = noLimitHp ? result.amount : Math.min(target.remaining, result.amount);
    stats.total += amount;
    if (index === 0) {
      stats.primary += amount;
      if (packet.firstVolley) firstVolleyDamage += amount;
    }
    const label = result.label ? result.type + "|" + result.label : result.type;
    const row = breakdown.get(label) ?? { type: result.type, label: result.label ?? "伤害", amount: 0 };
    row.amount += amount;
    breakdown.set(label, row);
    mark(EVENT.DAMAGE, result.label, amount);
    const current = frame(index);
    if (!packet.loss && current.fx.arcaneMax && result.type !== "element") target.resHits = Math.min(current.fx.arcaneMax, target.resHits + 1);
    if (!noLimitHp) {
      target.remaining -= amount;
      if (target.remaining <= EPSILON) {
        target.alive = false;
        stats.kills++;
        const personal = origin === "operator";
        if (personal) rt.kills++;
        const qualifies = ctx.profile.code !== "mlynar" || !packet.noAttackKill && !packet.nonAttack && !packet.poisonSource;
        if (isActive && personal && qualifies) rt.skillKills++;
        if (personal && packet.refundOnKill) gainSp(current.adjustedCost, true);
        gainSp(current.fx.killSp);
        addBattleLayers(ctx, rt, EVENT.DEFEAT, { personal });
        mark(EVENT.DEFEAT, "目标 " + (index + 1));
        createLethaniaUnit();
        if (a.repeatEnemy) schedule(now + 1, () => {
          const generation = target.generation + 1;
          Object.assign(target, newTarget(ctx.enemy), { generation });
          reloadAttack();
        });
      }
    }
  }
  function checkExecution(index, item) {
    const target = targets[index];
    if (!target.alive || !item.model.executeScale || noLimitHp || ctx.enemy.boss || ctx.enemy.immune ||
        executing || target.remaining >= item.attrs.atk * item.model.executeScale) return;
    executing = true;
    const fixed = target.remaining;
    const label = skill.name + " · 处决";
    recordHit({ type: "true", amount: fixed, label }, index, { derived: true, noAttackKill: true }, "operator");
    const choices = targets.flatMap((enemy, i) => enemy.alive ? [i] : []);
    if (choices.length) deal(choices[Math.floor(random() * choices.length)], {
      type: "arts", fixed, label: skill.name + " · 转伤", noCrit: true, derived: true,
    });
    executing = false;
  }
  function deal(index, packet, origin = "operator") {
    const target = targets[index];
    if (!entered || !target?.alive) return;
    if (packet.marksLogos && ctx.talents[1]?.params.duration) target.logosUntil = now + ctx.talents[1].params.duration;
    const item = frame(index);
    const [result] = packetResults(item, packet, random);
    recordHit(result, index, packet, origin);
    if (result.type !== "injury") checkExecution(index, item);
    if (packet.grantsSp) gainSp(packet.grantsSp);
    if (packet.uniform && target.alive) {
      const necrosis = item.enemy.elementKind === "dark";
      const ratio = ctx.moduleBase.ep_damage_ratio;
      if (ratio && result.type === "arts") deal(index, { type: "injury", fixed: result.amount * ratio,
        injuryKind: "dark", label: ctx.armor.name, derived: true, noCrit: true });
      if (packet.elementAtNecrosis && necrosis) deal(index, { type: "element", atk: packet.atk,
        scale: packet.elementAtNecrosis, label: packet.label + " · 凋亡附伤", derived: true, noCrit: true });
    }
    const eligiblePoison = packet.poisonSource === "bluep" || packet.poisonSource === "thorns";
    const killedByLogos = !target.alive && packet.marksLogos && !packet.derived;
    if ((!target.alive && !killedByLogos) || result.amount <= 0 || result.type === "injury" ||
        (packet.derived && !eligiblePoison)) return;
    if (!packet.derived && target.alive) {
      addBattleLayers(ctx, rt, EVENT.DAMAGE);
      for (const effect of item.fx.onDamageStatus) applyStatus(target, effect);
    }
    for (const dot of target.alive ? item.fx.dots : []) {
      if (eligiblePoison && dot.key !== "iberia") continue;
      addDot(target, { ...dot, packet: {
        type: "arts", atk: item.attrs.atk, fixed: dot.fixed, scale: dot.scale, derived: true, noCrit: true,
        noSource: dot.noSource, loss: dot.loss, poisonSource: dot.key, label: dot.label, source: dot.noSource ? "无来源" : item.op.name,
      } }, now);
    }
    for (const event of (packet.nonAttack ? [EVENT.DAMAGE] : [EVENT.HIT, EVENT.DAMAGE])) {
      for (const extra of procPackets(item, event, eligiblePoison ? { ...result, derived: false } : result,
        random, p => !p.beforeHit && (!killedByLogos || p.uniform) && (!eligiblePoison || p.label === "伊比利亚 · 弹射"))) {
        const choices = extra.uniform ? targets.flatMap((enemy, i) => enemy.alive ? [i] : []) : [];
        const other = extra.uniform ? choices[Math.floor(random() * choices.length)] :
          extra.adjacent ? targets.findIndex((enemy, i) => i !== index && enemy.alive) : index;
        if (extra.spread) targets.forEach((_, i) => { if (i !== index) deal(i, extra, origin); });
        else if (other >= 0) deal(other, extra.uniform ? { ...extra, marksLogos: true } : extra, origin);
      }
    }
  }
  function doAttack(item, options = {}, countSp = true, isNormalAttack = true) {
    const packetInfo = packetsForAttack(item, options);
    const suggestions = ctx.skill.minEnemyHp && item.ctx.skillActive;
    let targetIds = targets.flatMap((target, i) => target.alive &&
      (!suggestions || noLimitHp || target.remaining > ctx.enemy.hp * ctx.skill.minEnemyHp) ? [i] : []).slice(0, packetInfo.count);
    if (options.targetIndex != null) targetIds = targets[options.targetIndex]?.alive ? [options.targetIndex] : [];
    const centers = item.ctx.profile.code === "wisdel" ? wisdelCenters(item, targetIds.length, random) : [];
    const shared = new Map();
    const beforeHit = options.nonAttack ? [] : procPackets(item, EVENT.HIT, null, random, proc => proc.beforeHit);
    if (isNormalAttack) mark(EVENT.ATTACK, item.ctx.skillActive ? skill?.name : "普攻");
    for (const [order, index] of targetIds.entries()) {
      const packets = attackPacketsForTarget(item, packetInfo, options, order, centers, targetIds.length);
      if (packetInfo.extraHit > 0 && random() < packetInfo.extraHit) packets.push(packetInfo.packet);
      const generation = targets[index].generation;
      if (order === 0 && item.model.resDebuffRate) targets[index].resDebuff = {
        rate: item.model.resDebuffRate, end: now + item.model.debuffTime,
      };
      for (const [i, packet] of packets.entries()) {
        if (packet.hitChance != null) {
          if (!shared.has(packet.sharedRoll)) shared.set(packet.sharedRoll, random() < packet.hitChance);
          if (!shared.get(packet.sharedRoll)) continue;
        }
        const hit = () => {
          if (targets[index].generation !== generation || !targets[index].alive) return;
          mark(EVENT.HIT, "目标 " + (index + 1));
          if (!options.nonAttack && !packet.derived) {
            for (const status of item.fx.onAttackStatus) if (status.perHit || i === 0) applyStatus(targets[index], status);
          }
          if (!packet.derived) for (const extra of beforeHit) deal(index, extra);
          deal(index, { ...packet, refundOnKill: item.model.refundOnKill, firstVolley: options.firstVolley });
          if (countSp && i === 0 && item.fx.spPerAttack) gainSp(item.fx.spPerAttack);
        };
        const gap = item.model.hitEvery ?? a.hitGap;
        if (i && gap) schedule(now + i * gap, hit);
        else hit();
      }
    }
    if (isNormalAttack) {
      for (const extra of procPackets(item, EVENT.ATTACK, null, random, p => (cooldowns[p.label] ?? 0) <= now)) {
        if (extra.cd) cooldowns[extra.label] = now + extra.cd;
        const indices = extra.aoe ? targets.map((_, index) => index) : targetIds.slice(0, 1);
        for (const index of indices) deal(index, extra);
      }
      if (targetIds.length) {
        rt.attacks++;
        if (isActive) rt.skillAttacks++;
        else if (rage?.arcane_step) {
          rt.talulahRage = Math.max(0, (rt.talulahRage ?? 0) - 1);
          lastNormal = now;
        }
      }
      if (countSp && targetIds.length && skill?.recovery === "INCREASE_WHEN_ATTACK") gainSp(increment);
    }
    return targetIds.length;
  }
  function endSkill() {
    if (!isActive) return;
    mark(EVENT.SKILL_END, skill?.name);
    if (stats.casts === 1) {
      firstEnd = now;
      firstActiveDamage = stats.primary - activeDamageStart;
    }
    if (model.kind === "drain") offBoard = true;
    const endFrame = frame();
    isActive = false;
    ammunition = 0;
    rt.liberatorCarry = model.liberatorRetain && rt.skillKills > 0 ? endFrame.fx.liberatorCharge : 0;
    rt.offAt = now;
    rt.idleLock = undefined;
    activeEnd = Infinity;
    if (model.postStun) lockUntil = frameTime(now + model.postStun);
    for (const reward of endFrame.fx.skillEndSp) if (random() < reward.prob) gainSp(reward.amount, true);
    const killReward = endFrame.fx.killSpOnEnd;
    if (killReward) gainSp(Math.min(killReward.cap, killReward.perKill * rt.skillKills), true);
    if (sp >= endFrame.adjustedCost - EPSILON) readySince = now;
    nextAttack = Math.max(nextAttack, lockUntil);
    if (offBoard) nextAttack = Infinity;
    else reloadAttack();
  }
  function activate() {
    pendingActivation = false;
    const kind = model.kind;
    rt.idleLock = Math.max(0, now - rt.offAt);
    rt.castAt = now;
    rt.slashing = model.script === "slashes";
    rt.skillKills = 0;
    rt.skillAttacks = 0;
    isActive = true;
    rt.casts++;
    stats.casts++;
    if (sampledFirstCast === null) {
      sampledFirstCast = now;
      activeDamageStart = stats.primary;
    } else if (stats.casts === 2) {
      firstCycleEnd = now;
      firstCycleDamage = stats.primary - activeDamageStart;
    }
    if (model.kind !== "passive") {
      addBattleLayers(ctx, rt, EVENT.SKILL_START);
      startSupportedBondBuffs(ctx, rt, now);
      mark(EVENT.SKILL_START, skill.name);
    }
    const item = frame();
    const duration = estimateDuration(ctx, item.model, item);
    activeEnd = kind === "permanent" || duration < 0 ? Infinity : frameTime(now + duration);
    rt.activeUntil = activeEnd;
    if (model.opening) doAttack(item, model.opening, false, false);
    if (model.executeScale && hasEnemy()) targets.forEach((_, i) => checkExecution(i, frame(i)));
    if (model.tick?.every > 0) {
      const cast = rt.casts;
      const start = now;
      for (let t = start + model.tick.every; t <= Math.min(activeEnd, limit + EPSILON); t += model.tick.every) {
        const overlap = ctx.assumptions.summonOverlap && t - start <= 15 + EPSILON;
        schedule(t, () => {
          if (rt.casts !== cast || !isActive) return;
          doAttack(frame(), model.tick, false, false);
          if (overlap) doAttack(frame(), { ...model.tick, label: "海嗣 · " + skill.name }, false, false);
        });
      }
    }
    if (model.script) {
      nextAttack = Infinity;
      startScriptedSkill(item);
    } else if (kind === "sequence") {
      nextAttack = Infinity;
      for (const step of model.sequence) schedule(now + step.at, () => doAttack(frame(), step, false, false));
    } else if (kind === "instant") {
      if (!item.model.noDamage) doAttack(item, { nonAttack: true, firstVolley: !!(model.impactWindow && rt.casts === 1) }, false, false);
      if (model.debuffDef) rt.defDebuff = { amount: model.debuffDef, end: now + model.debuffTime };
      endSkill();
    } else if (kind === "strike") {
      activeEnd = frameTime(now + item.interval);
      nextAttack = activeEnd;
      doAttack(item, {}, false);
    } else {
      if (!item.specs.enabled) nextAttack = Infinity;
      reloadAttack();
    }
    beginSand();
  }

  function startScriptedSkill(item) {
    if (model.script === "ammo") {
      activeEnd = Infinity;
      ammunition = model.ammo;
      reloadAttack();
      for (let i = 0; i < model.summons; i++) summonShadow(i === 0 ? model.summonSp : 0);
      return;
    }
    if (model.script === "slashes") {
      let remaining = model.slashCount;
      const strike = () => {
        const index = entered ? targets.findIndex(target => target.alive) : -1;
        if (index >= 0 && remaining > 0) {
          doAttack(frame(index), { type: "arts", scale: model.slashScale, hits: 1, targetIndex: index,
            label: skill.name + " · 斩击" }, false, false);
          remaining--;
          if (!targets[index].alive && hasEnemy()) remaining++;
          if (remaining > 0 && hasEnemy()) {
            schedule(now + model.slashEvery, strike);
            return;
          }
        }
        rt.slashing = false;
        activeEnd = frameTime(now + model.duration);
        reloadAttack();
      };
      activeEnd = Infinity;
      schedule(now + model.slashEvery, strike);
      return;
    }
    let lastTarget = -1;
    let lastGeneration = -1;
    let ticks = 0;
    const cast = rt.casts;
    for (const step of priorityImpacts(item)) schedule(now + step.at, () => {
      if (!isActive || rt.casts !== cast || !hasEnemy()) return;
      if (model.script === "channel") {
        const index = targets.findIndex(target => target.alive);
        const generation = targets[index].generation;
        if (index !== lastTarget || generation !== lastGeneration) ticks = 0;
        lastTarget = index;
        lastGeneration = generation;
        doAttack(frame(index), { ...step, targetIndex: index, scale: channelScale(model, ticks++) }, false);
      } else doAttack(frame(), { ...step, atk: item.attrs.atk }, false, false);
    });
  }

  function summonShadow(initialSp) {
    if (!shadow || shadowCount >= a.wisdelSummons) return;
    ++shadowCount;
    mark(EVENT.DEPLOY, shadow.name);
    const attack = () => {
      if (offBoard) return;
      const index = entered ? targets.findIndex(target => target.alive && !target.shadowed) : -1;
      const chosen = index >= 0 ? index : entered ? targets.findIndex(target => target.alive) : -1;
      if (chosen < 0) {
        schedule(now + 0.5, attack);
        return;
      }
      targets[chosen].shadowed = true;
      deal(chosen, { type: "arts", fixed: shadow.atk, label: shadow.name, source: shadow.name,
        noSource: true, derived: true }, "summon");
      const returned = Math.floor(shadow.minSp + random() * (shadow.maxSp - shadow.minSp));
      schedule(now + shadow.cost - returned, attack);
    };
    schedule(now + shadow.cost - initialSp, attack);
  }

  function createLethaniaUnit() {
    const convenant = ctx.bonds.view.lethaniaShip;
    if (!a.covenantSummons || !convenant?.active || offBoard) return;
    const p = convenant.effects[0].params;
    const high = convenant.phaseCount >= p.power_bond_char_cnt;
    if (summons.size >= (high ? p.summon_cnt_max_2 : p.summon_cnt_max_1)) return;
    const levels = () => convenant.permanent + convenant.temporary + (rt.bondDelta.lethaniaShip ?? 0);
    const elite = high && random() < bound(p.big_prob_base + p.big_prob_per_stack * levels(), 0, p.big_prob_max);
    const unit = ctx.db.tokens[elite ? "enemy_9026_acltm" : "enemy_9025_aclts"];
    const panel = unit?.phases[0]?.panel;
    if (!panel) return;
    const placement = { attacks: 0 };
    const interval = attackTiming(panel.interval, panel.aspd ?? 100).seconds;
    summons.add(placement);
    if (elite) rt.orchestras = (rt.orchestras ?? 0) + 1;
    mark(EVENT.DEPLOY, unit.name);
    const lifespan = unit.params["Bleeding.interval"] / unit.params["Bleeding.hp_ratio"];
    const expires = now + lifespan;
    schedule(expires, () => { summons.delete(placement); if (elite) rt.orchestras--; });
    const strike = () => {
      const index = targets.findIndex(target => target.alive);
      if (index >= 0) {
        const fixed = panel.atk * (1 + p.atk_base + p.atk_per_stack * levels());
        const packet = { type: "arts", fixed, noSource: true, derived: true, label: unit.name, source: unit.name };
        deal(index, packet, "summon");
        const attacks = ++placement.attacks;
        if (elite && attacks % ((unit.spData?.maxSp ?? 3) + 1) === 0) deal(index, packet, "summon");
      }
      if (now + interval < expires) schedule(now + interval, strike);
    };
    const first = now + interval + a.firstAttack;
    if (first < expires) schedule(first, strike);
  }
  function beginSand() {
    const sag = ctx.bonds.view.sargonShip;
    if (!sag?.active || sag.phaseCount < 6 || !a.sandContact || !ctx.bondIds.has("sargonShip")) return;
    const p = sag.effects[2]?.params;
    if (!p || ctx.env.strategy === "band_sargon") return;
    const prefix = "act3autochess_bond_eff_sargon_power[tile_buff]";
    const levels = () => sag.permanent + sag.temporary + (rt.bondDelta.sargonShip ?? 0);
    const interval = p[prefix + "[mag_damage].interval"];
    const pulse = (key, name) => {
      const k = prefix + "[" + key + "]";
      const fixed = Math.min(p[k + ".magic_damage_max"], p[k + ".magic_damage_base"] + p[k + ".magic_damage_per_stack"] * levels());
      targets.forEach((_, index) => deal(index, { type: "arts", fixed, label: name, noSource: true, derived: true }, "environment"));
    };
    if (!sandRound) {
      sandRound = true;
      for (let t = now + interval; t <= limit; t += interval) schedule(t, () => pulse("mag_damage", "萨尔贡 · 流沙"));
    }
    const cast = rt.casts;
    for (let t = now + 1; t < Math.min(activeEnd, limit + EPSILON); t++) schedule(t, () => {
      if (rt.casts === cast && isActive) pulse("mag_damage_2", "萨尔贡 · 开技流沙");
    });
  }
  function requestSkill(item) {
    sp = Math.max(0, sp - item.adjustedCost);
    readySince = Infinity;
    castReadyAt = Infinity;
    if (model.startAnimation > 0) {
      pendingActivation = true;
      nextAttack = Infinity;
      schedule(now + model.startAnimation, activate);
    } else activate();
  }
  function prepareDeploy() {
    deployed = true;
    rt.offAt = now;
    addBattleLayers(ctx, rt, EVENT.DEPLOY);
    startSupportedBondBuffs(ctx, rt, now, true);
    const item = frame();
    const [spMin, spMax] = item.fx.deploySpRange ?? [0, 0];
    const randomSp = spMax > spMin ? Math.floor(spMin + random() * (spMax - spMin)) : 0;
    sp = Math.min(spLimit(item), (skill?.initialSp ?? 0) + item.fx.initialSp + randomSp);
    if (ctx.armor?.id === "uniequip_003_amgoat") {
      const q = ctx.talents[1]?.params ?? {};
      const min = q.attack_speed_min ?? 0;
      const max = q.attack_speed_max ?? 1;
      rt.deploymentAspd = Math.floor(min + random() * (max - min));
    }
    if (skill?.recovery === "INCREASE_WHEN_ATTACK" && item.fx.periodicSp) {
      const { every, amount } = item.fx.periodicSp;
      const grant = () => {
        if (offBoard) return;
        gainSp(amount);
        schedule(now + every, grant);
      };
      schedule(now + every, grant);
    }
    if (sp >= item.adjustedCost - EPSILON) readySince = now;
    mark(EVENT.DEPLOY, ctx.op.name);
    if (rage?.arcane_step) {
      const max = Math.round(rage.arcane_max / rage.arcane_step);
      const grow = () => {
        if (offBoard) return;
        if (now - lastNormal >= rage.arcane_idle_delay - EPSILON)
          rt.talulahRage = Math.min(max, (rt.talulahRage ?? 0) + 1);
        schedule(now + rage.arcane_step_interval, grow);
      };
      schedule(now + rage.arcane_step_interval, grow);
    }
    if (shadow && ctx.state.phase >= 2) summonShadow(shadow.initialSp);
    if (validSkill && model.kind === "passive") activate();
    reloadAttack();
    if (incomingPeriod > 0) nextIncoming = frameTime(Math.max(a.deployAt, a.enterAt) + incomingPeriod);
  }

  const triggers = ctx.db.skillTriggers ?? [];
  const trigger = triggers.find(row => row.charId === ctx.op.charId && [skill?.index, -1].includes(row.skillIndex)) ??
    triggers.find(row => row.subProfessionId === ctx.op.branchId) ??
    triggers.find(row => row.profession !== "NONE" && (ctx.op.profession === "重装" && row.profession === "TANK"));
  const always = trigger?.skillTriggerTypes.includes("ALWAYS");
  const eligible = () => deployed && validSkill && !offBoard && !isActive && !pendingActivation && now >= lockUntil - EPSILON &&
    model.kind !== "passive" && (hasEnemy() || always) && (!model.needsIncoming || lastIncoming > -Infinity);

  schedule(a.deployAt, prepareDeploy);
  schedule(a.enterAt, () => {
    entered = true;
    mark(EVENT.ENEMY_ENTER, "目标入场");
    if (isActive && model.executeScale) targets.forEach((_, i) => checkExecution(i, frame(i)));
    reloadAttack();
  });
  for (const source of ext) {
    const burn = () => {
      const index = targets.findIndex(target => target.alive);
      if (index >= 0) deal(index, { type: source.type, fixed: source.fixed, label: source.name, source: source.name,
        derived: true, noSource: true }, source.kind);
      schedule(now + source.every, burn);
    };
    schedule(Math.max(source.start, a.enterAt), burn);
  }
  if (ctx.bonds.view.ursusShip?.active && ctx.bonds.view.ursusShip.phaseCount >= 6 &&
      ctx.bondIds.has("ursusShip") && a.blocked > 0) {
    const ursus = ctx.bonds.view.ursusShip;
    const u = ursus.effects[0].params;
    for (let t = Math.max(a.deployAt, a.enterAt) + 1; t <= limit; t++) schedule(t, () => {
      if (offBoard) return;
      const atk = frame().attrs.atk;
      const scale = u.atk_scale_base + u.atk_scale_per_stack * (ursus.permanent + ursus.temporary + (rt.bondDelta.ursusShip ?? 0));
      targets.slice(0, a.blocked).forEach((_, index) => deal(index, { type: "arts", atk, scale,
        label: "乌萨斯 · 阻挡法伤", derived: true, noCrit: true }));
    });
  }

  let events = 0;
  while (events++ < 50000) {
    const oldFrame = frame();
    const rate = skill?.recovery === "INCREASE_WITH_TIME" && deployed && !isActive && !pendingActivation && !offBoard ?
      oldFrame.attrs.sp * increment : 0;
    const cost = oldFrame.adjustedCost;
    if (eligible() && model.kind !== "strike") {
      if (sp >= cost - EPSILON) {
        if (!Number.isFinite(castReadyAt))
          castReadyAt = frameAtOrAfter(Math.max(now, (Number.isFinite(readySince) ? readySince : now) + a.castDelay));
      } else castReadyAt = rate > 0 ? frameAtOrAfter(now + (cost - sp) / rate) : Infinity;
    } else castReadyAt = Infinity;
    let dotAt = Infinity;
    for (const target of targets) if (target.alive) for (const dot of target.dots) dotAt = Math.min(dotAt, dot.next);
    const soon = Math.min(queue[0]?.when ?? Infinity, nextAttack, nextIncoming, activeEnd, castReadyAt, dotAt,
      lockUntil > now + EPSILON ? lockUntil : Infinity);
    if (soon > limit + EPSILON || !Number.isFinite(soon)) break;
    const elapsed = Math.max(0, soon - now);
    const before = sp;
    sp = Math.min(spLimit(oldFrame), sp + elapsed * rate);
    if (rate > 0 && before < cost - EPSILON && sp >= cost - EPSILON) {
      readySince = now + (cost - before) / rate;
      if (model.kind !== "strike") castReadyAt = frameAtOrAfter(readySince + a.castDelay);
    }
    now = soon;

    while (queue[0]?.when <= now + EPSILON) queue.shift().task();
    if (nextIncoming <= now + EPSILON) {
      nextIncoming = frameTime(now + incomingPeriod);
      if (deployed && !offBoard && hasEnemy()) {
        lastIncoming = now;
        rt.takenDamage = true;
        mark(EVENT.TAKE_HIT);
        if (skill?.recovery === "INCREASE_WHEN_TAKEN_DAMAGE") gainSp(increment);
        const current = frame();
        if (current.fx.shieldSp && !shieldBroken) {
          shieldBroken = true;
          gainSp(current.fx.shieldSp);
        }
        if (current.model.counterScale) {
          doAttack(current, { type: "arts", hits: 1, scale: current.model.counterScale,
            targets: "all", nonAttack: true }, false, false);
          const stacks = (rt.counterStacks ?? []).filter(end => end > now);
          rt.counterStacks = [...stacks.slice(1 - model.stackCap), now + model.stackTime];
          endSkill();
        }
        if (ctx.profile.code === "mlynar" && ctx.talents[1]?.params.atk_scale) {
          const index = targets.findIndex(target => target.alive);
          if (index >= 0) deal(index, { type: "true", atk: current.attrs.atk, scale: ctx.talents[1].params.atk_scale,
            label: ctx.talents[1].name, derived: true, noCrit: true, noAttackKill: true });
        }
        if (current.model.reflect && a.incomingPhysical) deal(0, { type: "physical", atk: current.attrs.def,
          scale: current.model.reflect, label: "泡泡 · 反伤", derived: true }, "operator");
        const bond = ctx.bonds.view.steadShip;
        if (bond?.active && bond.phaseCount >= 3 && ctx.bondIds.has("steadShip")) {
          const p = bond.effects[0].params;
          if (!rt.lastGuard || now - rt.lastGuard >= p.cd_duration - EPSILON) {
            rt.frailUntil = now + p["weak[limit]"];
            rt.incomingFrail = p.damage_scale - 1;
            rt.lastGuard = now;
            deal(0, { type: "arts", fixed: p.base_damage_value + p.damage_value_per_stack * (bond.permanent + bond.temporary),
              label: "坚守 · 反伤", derived: true, noSource: true }, "environment");
          }
        }
      }
    }
    if (activeEnd <= now + EPSILON) endSkill();
    if (castReadyAt <= now + EPSILON && eligible() && model.kind !== "strike" && sp >= frame().adjustedCost - EPSILON) {
      requestSkill(frame());
    }
    if (nextAttack <= now + EPSILON) {
      nextAttack = Infinity;
      const current = frame();
      if (ammunition > 0 && hasEnemy() && !offBoard) {
        if (doAttack(current, {}, false)) ammunition--;
        if (ammunition === 0) {
          nextAttack = frameTime(now + frame(0, false).interval);
          endSkill();
        } else nextAttack = frameTime(now + current.interval);
      } else if (current.specs.enabled && hasEnemy() && !offBoard && !pendingActivation) {
        const ready = eligible() && model.kind === "strike" && (readySince + a.castDelay <= now + EPSILON) &&
          sp >= current.adjustedCost - EPSILON;
        if (ready) requestSkill(current);
        else {
          nextAttack = frameTime(now + current.interval);
          doAttack(current);
        }
      }
    }
    for (const [index, target] of targets.entries()) {
      if (!target.alive) continue;
      for (const dot of target.dots) if (dot.next <= now + EPSILON && dot.next <= dot.end + EPSILON) {
        deal(index, dot.packet, dot.noSource ? "environment" : "operator");
        dot.next += dot.every;
      }
      target.dots = target.dots.filter(dot => dot.next <= dot.end + EPSILON);
    }
    if (now >= lockUntil - EPSILON) reloadAttack();
    const last = points.at(-1);
    if (last.t === now) Object.assign(last, { damage: stats.primary, total: stats.total, sp });
    else points.push({ t: now, damage: stats.primary, total: stats.total, sp });
  }

  let point = 0;
  const curve = Array.from({ length: 121 }, (_, i) => {
    const t = limit * i / 120;
    while (point + 1 < points.length && points[point + 1].t <= t + EPSILON) point++;
    return { t, damage: points[point].damage, total: points[point].total, sp: points[point].sp };
  });
  if (model.impactWindow && sampledFirstCast !== null && sampledFirstCast + model.impactWindow <= limit + EPSILON) {
    firstEnd = frameTime(sampledFirstCast + model.impactWindow);
    firstActiveDamage = firstVolleyDamage;
  }
  return { ...stats, curve, log, composition: [...breakdown.values()], firstCast: sampledFirstCast,
    firstEnd, firstActiveDamage,
    activeDps: firstEnd > sampledFirstCast ? firstActiveDamage / (firstEnd - sampledFirstCast) : null,
    observedCycleDps: firstCycleEnd > sampledFirstCast ? firstCycleDamage / (firstCycleEnd - sampledFirstCast) : null,
    battleDps: stats.primary / limit, eventLimit: events >= 50000 };
}

export const SUPPORT = Object.freeze({ verified: "已验证机制下的理论值", estimate: "含简化假设的估算值",
  unavailable: "暂不支持计算", healing: "治疗／辅助 · 无直接输出" });

export function calculate(db, config, environment, options = {}) {
  const ctx = prepareCombat(db, config, environment);
  if (ctx.error) return { status: "unavailable", messages: [ctx.error], op: ctx.op };
  const info = staticComparison(ctx, !options.fast && environment.analysisMode !== "timeline");
  const notes = [...ctx.messages];
  if (ctx.skill.kind === "unavailable") notes.push(ctx.skill.reason);
  if (ctx.profile.code === "jaksel" && ctx.assumptions.incomingEvery > 0) notes.push("杰克的受击闪避触发攻速未计入");
  if (["sequence", "drain"].includes(ctx.skill.kind)) notes.push("技能动作及终止时点采用所列估算");

  if (info.normal.frame.fx.dots.length || info.skill?.frame.fx.dots.length) notes.push("静态持续伤害采用稳态叠层，时间轴逐次计入");
  if (info.normal.frame.fx.procs.some(proc => proc.type === "injury") && environment.analysisMode !== "timeline")
    notes.push("静态构成只显示伤害和损伤累积速率，元素爆发由时间轴结算");
  if (ctx.skill.repeatAspd) notes.push("静态循环采用首次技能攻速，后续开技的攻速由时间轴更新");
  if (ctx.profile.code === "oxi" && ctx.skill.kind === "reactive" && ctx.assumptions.incomingEvery === 0)
    notes.push("当前没有受击事件，反击伤害为零；可在战斗参数中填写受击间隔");
  if (ctx.assumptions.incomingEvery && ctx.bonds.view.steadShip?.phaseCount >= 3) notes.push("坚守反伤及脆弱仅在时间轴计入");
  if (ctx.assumptions.finiteHp && environment.analysisMode !== "timeline") notes.push("有限血量和击倒事件仅在时间轴计入");
  if (environment.external?.length) notes.push("独立来源按自定义固定基础伤害计入累计");
  if (environment.analysisMode === "timeline") notes.push("时间轴采用配置中的索敌、起手与段间隔假设");
  if (ctx.profile.mode === "healing") return { ...info, status: "healing", messages: notes, op: ctx.op, ctx };
  if (ctx.skill.kind === "unavailable" || ctx.profile.mode === "complex" || (!ctx.source && config.skill !== "none")) {
    return { ...info, status: "unavailable", normalStatus: ctx.profile.enabled && ctx.profile.reviewed ? "verified" : "estimate",
      messages: notes, op: ctx.op, ctx };
  }
  const timeline = environment.analysisMode === "timeline" && !options.fast ?
    simulate(ctx, !!options.trace) : null;
  if (timeline?.eventLimit) notes.push("时间轴达到计算事件预算，累计输出仅覆盖已处理区间");
  return { ...info, status: notes.length || !ctx.ranked ? "estimate" : "verified", messages: [...new Set(notes)],
    op: ctx.op, ctx, timeline,
    composition: timeline?.composition ?? info.composition,
    cumulative: timeline?.primary ?? info.cumulative, multi: timeline?.total ?? info.multi,
    curve: timeline?.curve ?? info.curve };
}

export function readMetric(report, key) {
  switch (key) {
    case "normal": return report.normal?.dps;
    case "skill": return report.skill?.dps;
    case "cycle": return report.cycleDps;
    case "cumulative": return report.cumulative;
    default: return null;
  }
}
