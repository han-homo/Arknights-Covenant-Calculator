import { EVENT, EPSILON, makeRandom, addDot, bound, attackTiming, secondsToFrames, frameTime, frameAtOrAfter } from "./rules.mjs";
import { procPackets, addBattleLayers, startSupportedBondBuffs, addElement, adjustTargetStatus, targetAt, safeExternalSources } from "./combat-effects.mjs";
import { prepareCombat, combatRuntime, combatFrame, packetResults, packetsForAttack, attackPacketsForTarget } from "./operators.mjs";
import { channelScale, priorityImpacts, wisdelCenters, wisdelShadow } from "./priority.mjs";
import { staticComparison, estimateDuration } from "./static.mjs";
import { summonOutput, timingSlots, trapImpact } from "./season-output.mjs";
import { kaltonProfile } from "./morphis.mjs";
import { buildSplashVolley, morphisNearby, wisdelBlastTargets } from "./splash.mjs";
import { leiziCurrentPacket } from "./regulation-output.mjs";
import { requiredSkillSp, shieldImpacts, spentSkillSp, vortexImpacts } from "./specialist-output.mjs";
import { levitationDuration, targetHealthRatio } from "./extended-output.mjs";

function newTarget(enemy) {
  return { alive: true, remaining: enemy.hp, dots: [], statuses: {}, triggered: new Set(), defReduction: 0,
    resHits: 0, injury: {}, elementUntil: 0, elementKind: null, generation: 0, wisdelMarked: false, trembleUntil: 0 };
}

function simulate(ctx, collectLog) {
  const a = ctx.assumptions;
  const random = makeRandom(a.seed);
  const rt = combatRuntime({ offAt: a.deployAt });
  const limit = a.seconds;
  const snap = seconds => frameTime(seconds, a.fps);
  const toFrames = seconds => secondsToFrames(seconds, a.fps);
  const atOrAfter = seconds => frameAtOrAfter(seconds, a.fps);
  const incomingPeriod = a.incomingEvery > 0 ? Math.max(1, toFrames(a.incomingEvery)) / a.fps : 0;
  const targets = Array.from({ length: ctx.enemy.targets }, () => newTarget(ctx.enemy));
  const model = ctx.skill;
  const skill = ctx.source;
  const code = ctx.profile.code;
  const isMystic = code === "veen" || code === "ebnhlz";
  const veenPoison = code === "veen" ? ctx.talents[1]?.params : null;
  const stockLimit = isMystic ? ctx.state.branchParams.times : 0;
  const eliteStock = code === "ebnhlz" ? ctx.talents[0]?.params.times_2 ?? 0 : 0;
  const freezeSp = ctx.state.traits.find(t => t.params.key === "act3autochess_gar_effect_addsp_inrange")?.params.sp ?? 0;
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
  let firstCycleTotal = null;
  let firstActiveTotal = null;
  let activeTotalStart = 0;
  let firstActiveHit = null;
  let firstTotalHit = null;
  let writerEnds = -Infinity;
  let writerReady = 0;
  let writerSkillUntil = 0;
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
  const kalton = kaltonProfile(ctx);
  const dolls = new Set();
  const rage = ctx.profile.code === "oxi" ? ctx.talents[0]?.params : null;
  let lastNormal = -Infinity;
  let shieldBroken = false;
  let shadowCount = 0;
  const mark = (event, note = "", amount = null) => {
    if (collectLog && log.length < 650) log.push({ t: now, frame: toFrames(now), event, note, amount, sp });
  };
  const schedule = (when, task) => {
    if (!Number.isFinite(when)) return;
    when = Math.max(now, snap(when));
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
      logosMarked: target.logosUntil > now, birdFrailUntil: target.birdFrailUntil,
      targetIndex: index, targetBornAt: target.bornAt, trembleUntil: target.trembleUntil,
      writerDebuff: target.writerDebuff, defStackCount: target.demetrUntil > now ? target.demetrStack : 0,
      droneStacks: target.droneStacks ?? 0, firstHitAt: target.firstHitAt, chongMarkUntil: target.chongMarkUntil, kaltonWaltz: target.kaltonWaltz }, now, active, liveEnemy);
  };
  const hasEnemy = () => entered && targets.some(target => target.alive);
  const spLimit = item => (model.canOvercharge && a.chargedSkill ? 1 : skill?.charges || 1) * item.adjustedCost;
  const costToActivate = item => requiredSkillSp(ctx, item.adjustedCost);
  function gainSp(value, force = false) {
    if (!skill || !(value > 0) || ((!force) && (isActive || pendingActivation)) || offBoard) return;
    const item = frame();
    const old = sp;
    sp = Math.min(spLimit(item), sp + value);
    const cost = costToActivate(item);
    if (old < cost - EPSILON && sp >= cost - EPSILON) readySince = now;
  }
  function reloadAttack() {
    if (!deployed || offBoard || Number.isFinite(nextAttack) || pendingActivation || isActive && model.kind === "strike") return;
    const current = frame();
    const hunter = current.fx.hunter;
    const canPrepare = isMystic && (rt.energy ?? 0) < stockLimit + eliteStock || hunter && rt.hunterRounds < hunter.limit;
    if ((hasEnemy() || canPrepare) && (current.specs.enabled || ammunition > 0))
      nextAttack = snap(Math.max(now + a.firstAttack, lockUntil));
  }
  function applyStatus(target, status) {
    if (status.once && target.triggered.has(status.once)) return;
    if (status.prob < 1 && random() >= status.prob) return;
    if (status.once) target.triggered.add(status.once);
    if (status.kind === "levitate") {
      const current = targetAt(ctx.enemy, target, now);
      const threshold = code === "heyak" ? ctx.talents[1]?.params.hp_ratio : null;
      const lighter = threshold != null && targetHealthRatio({ enemy: current, assumptions: a }) > threshold;
      const length = levitationDuration(current, status, lighter);
      if (!(length > 0)) return;
      status = { ...status, duration: length };
    }
    const wasStunned = target.statuses.stun > now || ctx.enemy.status === "stun";
    const wasFrozen = target.statuses.frozen > now || ctx.enemy.status === "frozen";
    const frozen = adjustTargetStatus(target, status, now, ctx.enemy);
    if (frozen && !wasFrozen) {
      addBattleLayers(ctx, rt, "frozen");
      gainSp(freezeSp);
    }
    if (status.kind === "stun" && !wasStunned && target.statuses.stun > now) addBattleLayers(ctx, rt, "stunned");
  }
  function recordHit(result, index, packet, origin) {
    const target = targets[index];
    if (!target.alive || !(result.amount > 0)) return;
    if (result.type === "injury") {
      if (target.elementUntil > now || ctx.enemy.elementActive) return;
      stats.injury += result.amount;
      const kinds = ["sanity", "water", "burn", "dark", "anger"];
      const kind = packet.injuryKind === "random" ? kinds[Math.floor(random() * kinds.length)] : packet.injuryKind;
      if (kind) {
        const yan = ctx.bonds.view.yanShip;
        const additional = yan?.active && yan.phaseCount >= 6 ? yan.effects[1]?.params ?? {} : {};
        const water = kind === "water" && deployed && !offBoard && code === "clemnt" ? frame(index).fx.waterRecovery ?? 1 : 1;
        const recovery = water + Math.min(additional.ep_break_recover_speed_max ?? 0,
          (additional.ep_break_recover_speed_base ?? 0) + (additional.ep_break_recover_speed_per_stack ?? 0) *
          ((yan?.permanent ?? 0) + (yan?.temporary ?? 0) + (rt.bondDelta.yanShip ?? 0)));
        const info = addElement(target, kind, result.amount, now, ctx.enemy.boss, recovery);
        if (info) resolveElementBreak(index, kind, info, recovery);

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
        if (deployed && !offBoard) spawnKalton(index);
        if (a.repeatEnemy) schedule(now + 1, () => {
          const generation = target.generation + 1;
          Object.assign(target, newTarget(ctx.enemy), { generation, bornAt: now });
          reloadAttack();
        });
      }
    }
  }
  function resolveElementBreak(index, kind, info, recovery = 1) {
    const target = targets[index];
    mark(EVENT.ELEMENT_BREAK, info.label);
    addBattleLayers(ctx, rt, EVENT.ELEMENT_BREAK);
    if (kind === "sanity") grantPalsy(index, 3);
    if (kind === "burn" && deployed && code === "blaze2") {
      const talent = ctx.talents[0];
      if (talent?.params.ep_damage_scale) deal(index, { type: "element", atk: frame(index).attrs.atk,
        scale: talent.params.ep_damage_scale, label: talent.name, derived: true, noCrit: true });
      if (ctx.moduleBase.duration) rt.blazeUntil = now + ctx.moduleBase.duration;
      if (isActive && model.refillOnBurn) {
        ammunition = Math.min(model.ammo, ammunition + model.refillOnBurn);
        mark("resource", "灼燃爆发 · 补弹", ammunition);
      }
    }
    const packet = { type: "element", noSource: true, derived: true, label: info.label, source: "无来源" };
    if (info.fixed) deal(index, { ...packet, fixed: info.fixed }, "element");
    if (kind === "water" && isActive && model.elementAmmo && target.alive && !targetAt(ctx.enemy, target, now).airborne)
      markClemBomb(index);
    if (info.tick) {
      const generation = target.generation;
      for (let i = 1; i <= info.duration; i++) schedule(now + i / recovery, () => {
        if (target.generation === generation) deal(index, { ...packet, fixed: info.tick(i) }, "element");
      });
    }
  }

  function markClemBomb(index) {
    const blast = model.elementAmmo;
    const cast = rt.casts;
    const generation = targets[index].generation;
    const next = Math.max(now, rt.clemBombUntil ?? 0);
    if (next >= now + blast.markTime - EPSILON) return;
    const launch = () => {
      const target = targets[index];
      if (!isActive || rt.casts !== cast || !ammunition || !target.alive ||
          target.generation !== generation || (rt.clemBombUntil ?? 0) > now + EPSILON) return;
      ammunition--;
      rt.clemBombUntil = now + blast.life;
      mark("resource", "与海为敌 · 剩余弹药", ammunition);
      const atk = frame(index).attrs.atk;
      const label = skill.name + " · 侵蚀齐射";
      for (let hit = 1; hit <= blast.hits; hit++) schedule(now + hit, () => {
        for (const [i, victim] of targets.entries()) {
          if (!victim.alive || targetAt(ctx.enemy, victim, now).airborne) continue;
          deal(i, { type: "physical", atk, scale: blast.physical, label, derived: true });
          deal(i, { type: "element", atk, scale: blast.element, label, derived: true, noCrit: true });
        }
      });
      if (ammunition === 0) activeEnd = now;
    };
    if (next > now + EPSILON) schedule(next, launch);
    else launch();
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
  function kaltonLimit() {
    return kalton.cap + (isActive ? model.tokenLimit ?? 0 : 0);
  }

  function engagedKaltons() {
    return [...dolls].slice(0, a.kaltonContact);
  }

  function spawnKalton(preferred = 0) {
    if (!kalton || offBoard) return;
    if (dolls.size >= kaltonLimit()) {
      const normal = [...dolls].find(unit => !unit.stacked);
      if (normal) normal.stacked = true;
      return;
    }
    const unit = { hp: kalton.hp, stacked: false, anchor: preferred };
    dolls.add(unit);
    mark(EVENT.DEPLOY, kalton.name);
    const attack = () => {
      if (!dolls.has(unit) || offBoard) return;
      if (entered && engagedKaltons().includes(unit)) {
        const canHit = target => target.alive && !targetAt(ctx.enemy, target, now).airborne;
        const index = targets[preferred] && canHit(targets[preferred]) ? preferred : targets.findIndex(canHit);
        if (index >= 0) deal(index, { type: "arts", fixed: kalton.atk, label: kalton.name, source: kalton.name,
          noSource: true, derived: true, kaltonHit: true }, "summon");
      }
      schedule(now + kalton.interval, attack);
    };
    schedule(now + Math.max(kalton.interval, a.firstAttack), attack);
  }

  function damageKalton(unit, amount, byMorphis = false) {
    if (!dolls.has(unit) || !(amount > 0)) return;
    unit.hp -= amount;
    if (unit.hp > EPSILON) return;
    if (unit.stacked) {
      unit.hp = kalton.hp;
      unit.stacked = false;
      mark("resource", "卡尔顿 · 堆叠复活");
    } else {
      dolls.delete(unit);
      mark(EVENT.DEFEAT, kalton.name);
    }
    if (model.stars) rt.morphStars = Math.min(model.stars.cap, (rt.morphStars ?? 0) + 1);
    const waltz = ctx.talents[1];
    const available = targets.flatMap((target, index) => target.alive &&
      morphisNearby(ctx.splashGeometry, unit.anchor, index, waltz?.params.range_radius) ? [index] : []);
    const index = available[Math.floor(random() * available.length)];
    if (waltz && index != null) {
      const p = waltz.params;
      addDot(targets[index], { key: "kaltonWaltz", cap: 1, every: p.interval, duration: p.damage_duration, packet: {
        type: "arts", atk: frame(index).attrs.atk, scale: p.damage_scale, label: waltz.name,
        derived: true, noCrit: true, kaltonHit: true,
      } }, now, a.fps);
    }
    const talent = ctx.talents[0].params;
    if (random() < (byMorphis ? talent.spawn_prob_morphs : talent.spawn_prob)) spawnKalton(index);
    if (isActive && model.extraSpawn && random() < model.extraSpawn) spawnKalton(index);
  }

  function updateNightmare(index, target, packet, origin, amount) {
    if (!kalton || !isActive || !model.nightmare || !target.alive || packet.nightmareWake) return;
    const nightmare = model.nightmare;
    if (target.nightmare?.until > now + EPSILON && target.nightmare.cast === rt.casts) {
      target.nightmare.damage += amount;
      if (ctx.enemy.hp > 0 && target.nightmare.damage >= 0.4 * ctx.enemy.hp) {
        target.nightmare = null;
        mark("status", "噩梦 · 惊醒");
        const atk = frame(index).attrs.atk;
        const burst = { type: "arts", atk, scale: nightmare.wakeScale, label: skill.name + " · 惊醒",
          derived: true, nonAttack: true, nightmareWake: true };
        if (a.morphCluster) targets.forEach((_, victim) => deal(victim, burst));
        else deal(index, burst);
      }
      return;
    }
    if ((origin === "operator" || packet.kaltonHit) && !ctx.enemy.sleepImmune && random() < nightmare.prob) {
      target.nightmare = { until: now + nightmare.duration, cast: rt.casts, damage: 0 };
      mark("status", "噩梦");
      spawnKalton(index);
    }
  }

  function deal(index, packet, origin = "operator") {
    const target = targets[index];
    if (!entered || !target?.alive) return;
    if (packet.marksLogos && ctx.talents[1]?.params.duration) target.logosUntil = now + ctx.talents[1].params.duration;
    const item = frame(index);
    const [result] = packetResults(item, packet, random);
    if (!result) return;
    recordHit(result, index, packet, origin);
    if (result.degenProc && result.amount > 0) target.trembleUntil = now + item.fx.degen.duration;
    if (kalton && result.type !== "injury" && result.amount > 0 && target.alive) {
      if (packet.kaltonHit) target.kaltonWaltz = (target.kaltonWaltz ?? 0) + 1;
      updateNightmare(index, target, packet, origin, result.amount);
    }
    if (result.type !== "injury") {
      checkExecution(index, item);
      if (result.amount > 0 && origin === "operator" && !packet.derived) {
        if (item.fx.angelPen && !packet.nonAttack)
          rt.angelPenStacks = Math.min(item.fx.angelPen.max_stack_cnt, (rt.angelPenStacks ?? 0) + 1);
        if (item.fx.chongMark && !isActive && !packet.nonAttack && random() < item.fx.chongMark.prob)
          target.chongMarkUntil = now + item.fx.chongMark.up_duration;
        if (packet.chongLift) {
          target.chongMarkUntil = now + item.fx.chongMark.up_duration;
          rt.chongLiftResolved = true;
        }
        if (code === "vulpis") target.firstHitAt ??= now;
        if (item.model.markedDamage) target.damageMark = rt.casts;
      }
      tryThresholdHit(index);
    }
    if (packet.grantsSp) gainSp(packet.grantsSp);
    if (packet.injuryRatio && result.amount > 0) deal(index, { type: "injury", fixed: result.amount * packet.injuryRatio,
      injuryKind: packet.injuryKind ?? "burn", label: packet.label + " · 损伤", derived: true, noCrit: true });
    if (packet.label === "旧日残影" && ctx.moduleBase.ep_damage_ratio && result.amount > 0) {
      deal(index, { type: "injury", fixed: result.amount * ctx.moduleBase.ep_damage_ratio, injuryKind: "dark",
        label: ctx.armor.name, derived: true, noCrit: true }, "summon");
    }
    if (code === "qiubai" && target.alive && !packet.derived && result.amount > 0) {
      const talent = ctx.talents[0];
      const generation = target.generation;
      if (talent) schedule(now + 0.1, () => {
        const current = frame(index);
        if (target.generation !== generation || !target.alive ||
            !(current.model.keepsSlow || current.enemy.bound || current.enemy.slowed)) return;
        deal(index, { type: "arts", atk: current.attrs.atk, scale: talent.params.atk_scale,
          label: talent.name, derived: true, noCrit: true });
      });
    }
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
      } }, now, a.fps);
    }
    for (const event of (packet.nonAttack ? [EVENT.DAMAGE] : [EVENT.HIT, EVENT.DAMAGE])) {
      for (const extra of procPackets(item, event, eligiblePoison ? { ...result, derived: false } : result,
        random, p => !p.beforeHit && (!killedByLogos || p.uniform) && (!eligiblePoison || p.label === "伊比利亚 · 弹射"))) {
        const choices = extra.uniform ? targets.flatMap((enemy, i) => enemy.alive ? [i] : []) : [];
        const other = extra.uniform ? choices[Math.floor(random() * choices.length)] :
          extra.adjacent ? targets.findIndex((enemy, i) => i !== index && enemy.alive) : index;
        if (extra.spread) targets.forEach((otherTarget, i) => {
          if (i === index || !otherTarget.alive) return;
          deal(i, extra, origin);
          if (extra.status && otherTarget.alive) applyStatus(otherTarget, extra.status);
        });
        else if (other >= 0) deal(other, extra.uniform ? { ...extra, marksLogos: true } : extra, origin);
      }
    }
  }
  function tryThresholdHit(index) {
    const threshold = isActive ? model.thresholdHit : null;
    const target = targets[index];
    if (!threshold || !entered || !target.alive || target.triggered.has("ju-low-health")) return;
    const current = frame(index);
    if (targetHealthRatio(current.ctx) >= threshold.ratio) return;
    target.triggered.add("ju-low-health");
    deal(index, { type: "physical", atk: current.attrs.atk, scale: threshold.scale * current.fx.atkMultiplier,
      label: skill.name + " · 低血追击", derived: true, noCrit: true });
  }

  function doAttack(item, options = {}, countSp = true, isNormalAttack = true) {
    const packetInfo = packetsForAttack(item, options);
    const suggestions = ctx.skill.minEnemyHp && item.ctx.skillActive;
    let targetIds = targets.flatMap((target, i) => target.alive &&
      (!suggestions || noLimitHp || target.remaining > ctx.enemy.hp * ctx.skill.minEnemyHp) ? [i] : []).slice(0, packetInfo.count);
    if (options.targetIndex != null) targetIds = packetInfo.count > 0 && targets[options.targetIndex]?.alive ? [options.targetIndex] : [];
    const volley = buildSplashVolley(item, packetInfo, targetIds, { random, options });
    const legacyCenters = !volley && item.model.extraShocks ? wisdelCenters(item, targetIds.length) : [];
    const splashActions = [];
    const selfSplash = isNormalAttack && volley?.kind === "morphis" ? [...dolls] : [];
    const firstSplash = volley && isActive && sampledFirstCast !== null && firstActiveHit === null;
    if (firstSplash) firstActiveHit = firstTotalHit = 0;
    const shared = new Map();
    const primaryBefore = stats.primary;
    const totalBefore = stats.total;
    if (isNormalAttack) {
      mark(EVENT.ATTACK, item.ctx.skillActive ? skill?.name : "普攻");
      if (item.fx.angelPen && targetIds.length) {
        if (now - (rt.angelLastAttack ?? -Infinity) >= item.fx.angelPen.duration - EPSILON) rt.angelPenStacks = 0;
        rt.angelLastAttack = now;
      }
    }
    for (const [order, index] of targetIds.entries()) {
      const packets = volley?.receivers.get(index) ??
        attackPacketsForTarget(item, packetInfo, options, order, legacyCenters, targetIds.length);
      if (packets.length && packetInfo.extraHit > 0 && random() < packetInfo.extraHit) {
        const last = packets.at(-1);
        packets.push(volley ? { ...packetInfo.packet, splashStep: last.splashStep, splashDelay: last.splashDelay } : packetInfo.packet);
      }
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
          const target = targets[index];
          const actionPrimary = stats.primary;
          const actionTotal = stats.total;
          if (packet.wisdelMark) target.wisdelMarked = true;
          if (i === 0 && options.hitStatus && !options.groundOnly) applyStatus(target, options.hitStatus);
          if (i === 0 && item.model.coldPulse) {
            const status = { kind: "cold", duration: item.model.coldPulse, prob: 1 };
            for (let layer = 0; layer < (item.fx.chargeRequired ?? 1); layer++) applyStatus(target, status);
          }
          if (i === 0 && options.nonAttack && item.model.hitStatus && !options.hitStatus) applyStatus(target, item.model.hitStatus);
          if (!packet.nonAttack && !packet.derived) {
            if (i === 0 && item.fx.defStack) {
              const stack = target.demetrUntil > now ? target.demetrStack : 0;
              target.demetrStack = Math.min(item.fx.defStack.cap, stack + 1);
              target.demetrUntil = now + item.fx.defStack.duration;
              if (item.model.growDefCap && target.demetrStack === item.fx.defStack.cap)
                applyStatus(target, { kind: "slow", duration: item.fx.defStack.duration, prob: 1 });
            }
            for (const status of item.fx.onAttackStatus) if (status.perHit || i === 0) applyStatus(target, status);
            for (const extra of procPackets(frame(index), EVENT.HIT, null, random, proc => proc.beforeHit)) deal(index, extra);
          }
          deal(index, { ...packet, refundOnKill: item.model.refundOnKill, firstVolley: options.firstVolley }, options.origin);
          if (packet.wisdelShock && random() < volley.chance && target.wisdelMarked && target.alive) {
            for (const victim of wisdelBlastTargets(item, index, targets.map((_, id) => id))) {
              deal(victim, volley.blast);
              if (targets[victim].alive && volley.blast.stun > 0)
                applyStatus(targets[victim], { kind: "stun", duration: volley.blast.stun, prob: 1 });
            }
          }
          if (firstSplash) {
            firstActiveHit += stats.primary - actionPrimary;
            firstTotalHit += stats.total - actionTotal;
          }
          if (i === 0 && options.groundOnly && options.hitStatus && target.alive) applyStatus(target, options.hitStatus);
          if (!packet.nonAttack && veenPoison && target.alive) poisonVeen(target, 1);
          if (!packet.nonAttack && item.model.birdFrail) target.birdFrailUntil = now + item.model.fragileTime;
          if (!packet.nonAttack && code === "whitw2" && i === packets.length - 1)
            target.droneStacks = (target.droneStacks ?? 0) + 1;
          if (countSp && i === 0 && item.fx.spPerAttack) gainSp(item.fx.spPerAttack);
        };
        const gap = item.model.hitEvery ?? a.hitGap;
        if (volley) splashActions.push({ step: packet.splashStep, delay: packet.splashDelay ?? 0, main: !!packet.splashMain, hit });
        else if (i && gap) schedule(now + i * gap, hit);
        else hit();
      }
    }
    const splashGap = volley?.kind === "wisdel" ? a.hitGap : 0;
    splashActions.sort((a, b) => a.step - b.step || Number(b.main) - Number(a.main));
    const splashStarted = now;
    for (const { delay, hit } of splashActions) {
      if (delay && splashGap) schedule(splashStarted + delay * splashGap, hit);
      else hit();
    }
    for (const center of selfSplash.length ? volley.centers : []) {
      for (const doll of selfSplash) {
        if (dolls.has(doll) && morphisNearby(item.ctx.splashGeometry, center, doll.anchor))
          damageKalton(doll, item.attrs.atk * item.model.splash * (1 - kalton.res / 100), true);
      }
    }
    if (isNormalAttack && volley?.kind === "leizi" && !item.enemy.airborne) {
      const packet = leiziCurrentPacket(item);
      for (const id of targetIds) {
        if (!volley.receivers.get(id)?.length) continue;
        const generation = targets[id].generation;
        const current = item.model.leiziCurrent;
        for (let i = 0; i < a.leiziCurrentHits; i++) {
          const launch = now + current.launchEvery * (i + 1);
          for (let hit = 0; hit < a.leiziCurrentRepeats; hit++) schedule(launch + current.hitEvery * hit, () => {
            const target = targets[id];
            if (target.generation !== generation || !target.alive || offBoard || frame(id).enemy.airborne) return;
            deal(id, packet);
            applyStatus(target, { kind: "tremble", duration: current.tremble, prob: current.prob });
          });
        }
      }
    }
    if (isNormalAttack) {
      for (const [i, extra] of procPackets(item, EVENT.ATTACK, null, random,
        p => (cooldowns[p.label] ?? 0) <= now).entries()) {
        if (extra.cd) cooldowns[extra.label] = now + extra.cd;
        const indices = extra.aoe ? targets.map((_, index) => index) : targetIds.slice(0, 1);
        const apply = index => {
          deal(index, extra);
          if (extra.status && targets[index].alive) applyStatus(targets[index], extra.status);
        };
        if (i > 0 && extra.delayEvery) {
          const generations = indices.map(index => targets[index].generation);
          schedule(now + i * extra.delayEvery, () => indices.forEach((index, order) => {
            if (targets[index].generation === generations[order]) apply(index);
          }));
        } else for (const index of indices) apply(index);
      }
      if (item.fx.tailor && a.tailorTypes > 0) for (const index of targetIds) {
        const target = targets[index];
        if (!target.alive || (target.tailorAfter ?? 0) > now + EPSILON || random() >= item.fx.tailor.prob) continue;
        target.tailorAfter = now + 0.2;
        target.tailorStatuses ??= {};
        const type = Math.floor(random() * a.tailorTypes);
        target.tailorStatuses[type] = now + item.fx.tailor.duration;
      }
      if (targetIds.length) {
        rt.attacks++;
        if (isActive) rt.skillAttacks++;
        else if (rage?.arcane_step) {
          rt.talulahRage = Math.max(0, (rt.talulahRage ?? 0) - 1);
          lastNormal = now;
        }
      }
      if (countSp && targetIds.length && skill?.recovery === "INCREASE_WHEN_ATTACK")
        gainSp(increment + (item.fx.extraAttackSp ?? 0));
    }
    if (isActive && sampledFirstCast !== null && firstActiveHit === null && !options.nonAttack && targetIds.length) {
      firstActiveHit = stats.primary - primaryBefore;
      firstTotalHit = stats.total - totalBefore;
    }
    return targetIds.length;
  }

  function poisonVeen(target, layers) {
    const duration = veenPoison["attack@duration"];
    target.veenUntil = now + duration;
    for (let i = 0; i < layers; i++) addDot(target, { key: "veen", every: 1, duration, cap: veenPoison["attack@max_stack_cnt"],
      packet: { type: "arts", fixed: veenPoison["attack@value"], label: "战争技艺", derived: true, noCrit: true } }, now);
  }

  function mysticAttack(item, index) {
    const stored = code === "ebnhlz" && !(ctx.enemy.elite || ctx.enemy.boss) ? Math.min(stockLimit, rt.energy) : rt.energy;
    if (!doAttack(item, { targetIndex: index })) return false;
    const start = now;
    const atk = item.attrs.atk;
    const merging = ctx.state.branchParams.merge_cnt;
    if (!(isActive && model.kind === "stockAmmo")) {
      const merged = merging ? Math.floor(stored / merging) : 0;
      const simple = stored - merged * (merging ?? 0);
      const storedScale = code === "ebnhlz" ? ctx.talents[0].params.atk_scale * (item.model.storedScale ?? 1) : 1;
      for (const [count, scale] of [[simple, storedScale], [merged, merging]]) {
        for (let n = 0; n < count; n++) {
          deal(index, { type: "arts", atk, scale, label: merged && scale === merging ? "转置能量" : "储存能量", derived: true, noCrit: true });
          if (veenPoison && targets[index].alive) poisonVeen(targets[index], scale === merging ? merging : 1);
        }
      }
      if (isActive && model.onAttackCap) rt.skillAttacks += stored;
    } else if (stored > 0) {
      ammunition = Math.max(0, ammunition - stored);
      mark("resource", "发射存能并扣除弹药", stored);
      let previous = index;
      const used = new Set([index]);
      for (let jump = 1; jump <= stored; jump++) schedule(start + jump * 0.5, () => {
        if (!entered) return;
        const choices = targets.flatMap((target, idx) => target.alive && idx !== previous ? [idx] : []);
        const next = choices.find(idx => !used.has(idx)) ?? choices[0];
        if (next == null) return;
        previous = next;
        used.add(next);
        deal(next, { type: "arts", atk, scale: model.bounceScale, label: "用赤铁铭记 · 弹射", derived: true, noCrit: true });
        if (veenPoison && targets[next].alive) poisonVeen(targets[next], 1);
      });
    }
    rt.energy -= stored;
    return true;
  }

  function grantPalsy(index, count) {
    const target = targets[index];
    const neuro = isActive ? model.neuro : null;
    const cap = neuro?.cap ?? 3;
    const changes = (target.palsyStacks ?? 0) + count;
    target.palsyStacks = Math.min(changes, cap);
    if (!neuro || changes <= cap) return;
    const cast = rt.casts;
    const generation = target.generation;
    const victims = [index, ...targets.flatMap((other, i) => other.alive && i !== index ? [i] : []).slice(0, neuro.jump)];
    const countHits = (changes - cap) * victims.length;
    const start = Math.max(now, target.echoNext ?? now);
    target.echoNext = start + (changes - cap) * neuro.every;
    for (let i = 0; i < countHits; i++) schedule(start + Math.floor(i / victims.length) * neuro.every, () => {
      if (!isActive || cast !== rt.casts || generation !== target.generation) return;
      const victim = victims[i % victims.length];
      deal(victim, { type: "element", atk: frame(victim).attrs.atk, scale: neuro.scale,
        label: "无言为真 · 麻痹溢出", derived: true, noCrit: true });
    });
  }

  function startSeasonSummon(item) {
    const unit = summonOutput(ctx, item.model);
    if (!unit) return;
    const interval = attackTiming(unit.interval, unit.aspd, { fps: a.fps }).seconds;
    const base = { type: unit.type, atk: unit.atk, scale: unit.scale, label: unit.name,
      source: unit.name, noSource: true, derived: true };
    const attack = packet => {
      if (offBoard || !hasEnemy()) return;
      const index = targets.findIndex(target => target.alive);
      deal(index, packet, "summon");
      if (unit.debuff) targets[index].writerDebuff = { rate: unit.debuff.rate, end: now + unit.debuff.duration };
    };
    if (item.model.lion) {
      mark(EVENT.DEPLOY, unit.name);
      const cast = rt.casts;
      for (const offset of timingSlots(unit.life, interval, a.firstAttack, a.fps))
        schedule(now + offset, () => { if (isActive && rt.casts === cast) attack(base); });
      return;
    }
    if (now >= writerEnds - EPSILON) {
      if (now < writerReady - EPSILON) return;
      const life = unit.deploymentLife;
      writerEnds = snap(now + life);
      writerReady = snap(writerEnds + unit.redeploy);
      mark(EVENT.DEPLOY, unit.name);
      for (const offset of timingSlots(life, unit.normalInterval, a.firstAttack, a.fps))
        schedule(now + offset, () => { if (now >= writerSkillUntil - EPSILON) attack({ ...base, scale: 1 }); });
    }
    if (unit.hits) {
      for (let i = 0; i < unit.hits; i++)
        if (i === 0 || !a.hitGap) attack(base);
        else schedule(now + i * a.hitGap, () => { if (now < writerEnds - EPSILON) attack(base); });
    } else {
      writerSkillUntil = Math.min(writerEnds, snap(now + unit.life));
      for (const offset of timingSlots(writerSkillUntil - now, interval, a.firstAttack, a.fps))
        schedule(now + offset, () => attack(base));
    }
  }

  function endSkill() {
    if (!isActive) return;
    mark(EVENT.SKILL_END, skill?.name);
    if (stats.casts === 1) {
      firstEnd = now;
      firstActiveDamage = stats.primary - activeDamageStart;
      firstActiveTotal = stats.total - activeTotalStart;
    }
    if (model.kind === "drain" || frame().model.withdrawOnEnd) offBoard = true;
    if (model.growDefCap) for (const enemy of targets) {
      enemy.demetrStack = Math.min(enemy.demetrStack ?? 0, ctx.talents[0].params["attack@limited_stack_cnt"]);
    }
    const endFrame = frame();
    isActive = false;
    ammunition = 0;
    rt.liberatorCarry = model.liberatorRetain && rt.skillKills > 0 ? endFrame.fx.liberatorCharge : 0;
    rt.offAt = model.leiziRetain && sp >= endFrame.adjustedCost - EPSILON ? now - rt.idleLock : now;
    rt.idleLock = undefined;
    activeEnd = Infinity;
    if (model.postStun) lockUntil = snap(now + model.postStun);
    for (const reward of endFrame.fx.skillEndSp) if (random() < reward.prob) gainSp(reward.amount, true);
    const killReward = endFrame.fx.killSpOnEnd;
    if (killReward) gainSp(Math.min(killReward.cap, killReward.perKill * rt.skillKills), true);
    if (code === "chyue") {
      const reward = rt.skillKills ? ctx.talents[1]?.params.sp : ctx.moduleBase.sp;
      gainSp(reward, true);
      if (rt.chongLiftResolved && !rt.skillKills) gainSp(ctx.moduleBase.sp, true);
    }
    if (sp >= costToActivate(endFrame) - EPSILON) readySince = now;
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
    rt.chongLiftResolved = false;
    rt.leiziStacks = 0;
    isActive = true;
    rt.casts++;
    stats.casts++;
    if (sampledFirstCast === null) {
      sampledFirstCast = now;
      activeDamageStart = stats.primary;
      activeTotalStart = stats.total;
    } else if (stats.casts === 2) {
      firstCycleEnd = now;
      firstCycleDamage = stats.primary - activeDamageStart;
      firstCycleTotal = stats.total - activeTotalStart;
    }
    if (model.kind !== "passive") {
      addBattleLayers(ctx, rt, EVENT.SKILL_START);
      startSupportedBondBuffs(ctx, rt, now);
      mark(EVENT.SKILL_START, skill.name);
    }
    const item = frame();
    const duration = estimateDuration(ctx, item.model, item);
    activeEnd = kind === "permanent" || duration < 0 ? Infinity : snap(now + duration);
    rt.activeUntil = activeEnd;
    if (item.model.opening) doAttack(item, item.model.opening, false, false);
    if (model.leiziGrowth && a.leiziOpeningStacks && item.model.opening)
      rt.leiziStacks = Math.min(model.leiziGrowth.cap, a.leiziTiles);
    for (let i = 0; i < (item.model.spawnTokens ?? 0); i++) spawnKalton(i % targets.length);
    for (const step of vortexImpacts(item)) schedule(now + step.at, () => {
      if (!isActive) return;
      doAttack(frame(), step, false, false);
      targets.forEach((target, index) => {
        if (!target.alive) return;
        deal(index, { type: "injury", fixed: item.model.vortex.injury, injuryKind: "water",
          label: step.label + " · 侵蚀损伤", derived: true, noCrit: true });
      });
    });
    if (item.model.elementAmmo) ammunition = item.model.elementAmmo.rounds;
    if (model.prelude) doAttack(item, model.prelude, false, false);
    if (model.closing) schedule(now + model.closing.at, () => {
      if (isActive) doAttack(frame(), model.closing, false, false);
    });
    if (model.neuro) {
      const activations = Math.min(model.neuro.triggers, 1 + a.teamCasts);
      targets.forEach((target, index) => { if (target.alive) grantPalsy(index, activations * model.neuro.grant); });
    }
    if (model.lion || model.writer) startSeasonSummon(item);
    if (model.executeScale && hasEnemy()) targets.forEach((_, i) => checkExecution(i, frame(i)));
    if (model.thresholdHit) targets.forEach((_, index) => tryThresholdHit(index));
    if (model.markedDamage) {
      const cast = rt.casts;
      for (const offset of timingSlots(duration, 1, 1, a.fps)) schedule(now + offset, () => {
        if (!isActive || rt.casts !== cast) return;
        targets.forEach((target, index) => {
          if (target.damageMark === cast) deal(index, { type: "true", fixed: model.markedDamage,
            noSource: true, derived: true, label: "死境硝烟 · 真伤" }, "environment");
        });
      });
    }
    const tick = item.model.tick;
    if (tick?.every > 0) {
      const cast = rt.casts;
      const start = now + (model.scatter ?? (model.groundBurn ? a.firstAttack : 0));
      for (let t = start + tick.every; t <= Math.min(activeEnd, limit + EPSILON); t += tick.every) {
        if (tick.noOverlap && t >= activeEnd - EPSILON) break;
        const overlap = !tick.noOverlap && a.summonOverlap && t - start <= 15 + EPSILON;
        schedule(t, () => {
          if (rt.casts !== cast || !isActive) return;
          doAttack(frame(), tick, false, false);
          if (overlap) doAttack(frame(), { ...tick, label: "海嗣 · " + skill.name }, false, false);
        });
      }
    }
    if (model.script) {
      nextAttack = Infinity;
      startScriptedSkill(item);
    } else if (kind === "stockAmmo") {
      activeEnd = Infinity;
      ammunition = model.ammo;
      reloadAttack();
    } else if (kind === "sequence") {
      nextAttack = Infinity;
      for (const step of model.sequence) schedule(now + step.at, () => doAttack(frame(), step, false, false));
    } else if (kind === "instant") {
      const starTargets = model.stars ? [...dolls] : [];
      if (model.stars) rt.morphStars = 0;
      if (!item.model.noDamage) {
        const impact = model.trap ? trapImpact(ctx, rt.energy) :
          { nonAttack: !model.writerCycle && !model.notes && !model.chongLift, firstVolley: !!(model.impactWindow && rt.casts === 1) };
        doAttack(item, impact, false, false);
        if (model.trap) rt.energy = 0;
        for (const doll of starTargets) damageKalton(doll, item.attrs.atk * item.specs.scale * (1 - kalton.res / 100), true);
      }
      if (model.debuffDef) rt.defDebuff = { amount: model.debuffDef, end: now + model.debuffTime };
      endSkill();
    } else if (kind === "strike") {
      activeEnd = snap(now + (item.model.shield ? duration : item.interval));
      nextAttack = activeEnd;
      doAttack(item, {}, false);
      for (const step of shieldImpacts(item))
        schedule(now + step.at, () => doAttack(frame(), step, false, false));
      if (item.fx.hunter) rt.hunterRounds = Math.max(0, rt.hunterRounds - 1);
    } else {
      if (!item.specs.enabled || model.scatter) nextAttack = Infinity;
      if (model.scatter || item.model.attackDelay != null) nextAttack = snap(now + (model.scatter ?? item.model.attackDelay) + a.firstAttack);
      reloadAttack();
    }
    beginSand();
  }

  function startScriptedSkill(item) {
    if (model.script === "ammo") {
      activeEnd = Infinity;
      ammunition = item.model.ammo;
      reloadAttack();
      for (let i = 0; i < (model.summons ?? 0); i++) summonShadow(i === 0 ? model.summonSp : 0);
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
        activeEnd = snap(now + model.duration);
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
    const interval = attackTiming(panel.interval, panel.aspd ?? 100, { fps: a.fps }).seconds;
    summons.add(placement);
    if (elite) rt.orchestras = (rt.orchestras ?? 0) + 1;
    mark(EVENT.DEPLOY, unit.name);
    const lifespan = Math.ceil(1 / unit.params["Bleeding.hp_ratio"] - EPSILON) * unit.params["Bleeding.interval"];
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
  function startKjerag() {
    const bond = ctx.bonds.view.kjeragShip;
    if (!bond?.active || bond.phaseCount < 6) return;
    const levels = () => bond.permanent + bond.temporary + (rt.bondDelta.kjeragShip ?? 0);
    if (ctx.env.strategy === "band_kjerag2") {
      const unit = ctx.db.tokens.enemy_9024_acsgnt;
      const panel = unit?.phases[0]?.panel;
      if (!a.covenantSummons || !panel) return;
      mark(EVENT.DEPLOY, unit.name);
      const interval = attackTiming(panel.interval, panel.aspd ?? 100, { fps: a.fps }).seconds;
      const t = unit.params;
      const strike = () => {
        if (hasEnemy()) {
          const fixed = panel.atk * (1 + t["BondBuff.base_atk"] + t["BondBuff.attack_per_stack"] *
            Math.floor(levels() / t["BondBuff.stackStep"]));
          const packet = { type: "physical", fixed, label: unit.name, source: unit.name, noSource: true, derived: true };
          targets.forEach((target, index) => {
            if (target.alive && !targetAt(ctx.enemy, target, now).airborne) deal(index, packet, "summon");
          });
        }
        schedule(now + interval, strike);
      };
      schedule(now + Math.max(a.firstAttack, interval), strike);
      return;
    }
    const p = bond.effects[0].params;
    const interval = p["bond_eff_kjerag[storm].interval"];
    if (!(interval > 0)) return;
    for (let t = now + interval; t <= limit; t += interval) schedule(t, () => {
      if (!hasEnemy()) return;
      const duration = p["bond_eff_kjerag[storm].base_time"] + p["bond_eff_kjerag[storm].time_per_stack"] * levels();
      mark("status", "谢拉格 · 寒风");
      targets.forEach(target => { if (target.alive) applyStatus(target, { kind: "cold", duration, prob: 1 }); });
    });
  }

  function startTailor() {
    if (ctx.env.strategy !== "band_siracusa" || !frame().fx.tailor) return;
    const burst = () => {
      const effect = frame().fx.tailor;
      if (hasEnemy() && effect) for (const target of targets) {
        const ailments = ["cold", "frozen", "stun", "fear", "bind", "slow", "palsy"];
        const confirmed = ailments.filter(kind => ctx.enemy.status === kind || target.statuses[kind] > now + EPSILON).length;
        const estimated = Object.values(target.tailorStatuses ?? {}).filter(until => until > now + EPSILON).length;
        if (!target.alive || confirmed + estimated < effect.minimum) continue;
        const packet = { type: "true", fixed: effect.damage, label: "量体裁衣 · 异常爆发", derived: true, noSource: true };
        targets.forEach((_, index) => deal(index, packet, "environment"));
      }
      schedule(now + 1, burst);
    };
    schedule(now + 1, burst);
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
    sp = Math.max(0, sp - spentSkillSp(ctx, item.adjustedCost));
    readySince = Infinity;
    castReadyAt = Infinity;
    if (model.startAnimation > 0) {
      pendingActivation = true;
      nextAttack = Infinity;
      if (model.aglnaGlide) schedule(now + a.aglnaGlideDelay, () => {
        targets.forEach((target, index) => {
          if (!target.alive || !entered) return;
          const enemy = frame(index).enemy;
          if (enemy.airborne) applyStatus(target, { kind: "grounded", prob: 1,
            duration: model.aglnaGlide.grounded * (enemy.weight > 3 ? 0.5 : 1) });
          else applyStatus(target, { kind: "levitate", prob: 1, duration: model.aglnaGlide.levitate });
        });
      });
      schedule(now + model.startAnimation, activate);
    } else activate();
  }
  function prepareDeploy() {
    deployed = true;
    rt.offAt = now;
    if (kalton) {
      rt.morphStars = a.morphStars;
      for (const target of targets) target.kaltonWaltz = a.kaltonWaltz;
      for (let i = 0; i < Math.min(kalton.cap, a.kaltonStarting); i++) spawnKalton(i % targets.length);
    }
    rt.energy = Math.min(stockLimit + eliteStock, a.initialEnergy);
    rt.hunterRounds = frame().fx.hunter?.limit ?? 0;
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
    if (item.fx.leiziThunder) {
      const tiles = Array(a.leiziTiles);
      const thunder = () => {
        if (offBoard) return;
        for (let tile = 0; tile < tiles.length; tile++) {
          if (tiles[tile] === undefined) {
            tiles[tile] = Math.floor(random() * 15);
            continue;
          }
          if (++tiles[tile] < 15) continue;
          tiles[tile] = 3 + Math.floor(random() * 5);
          const strike = frame();
          const bolt = strike.fx.leiziThunder;
          for (let index = tile; index < targets.length; index += tiles.length)
            deal(index, { type: "arts", atk: strike.attrs.atk, scale: bolt.scale, label: bolt.name, derived: true, noCrit: true });
          if (isActive && model.leiziGrowth)
            rt.leiziStacks = Math.min(model.leiziGrowth.cap, rt.leiziStacks + 1);
        }
        schedule(now + item.fx.leiziThunder.every, thunder);
      };
      schedule(now + item.fx.leiziThunder.every, thunder);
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
    if (sp >= costToActivate(item) - EPSILON) readySince = now;
    mark(EVENT.DEPLOY, ctx.op.name);
    startTailor();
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
    if (incomingPeriod > 0) nextIncoming = snap(Math.max(a.deployAt, a.enterAt) + incomingPeriod);
  }

  const triggers = ctx.db.skillTriggers ?? [];
  const trigger = triggers.find(row => row.charId === ctx.op.charId && [skill?.index, -1].includes(row.skillIndex)) ??
    triggers.find(row => row.subProfessionId === ctx.op.branchId) ??
    triggers.find(row => row.profession !== "NONE" && (ctx.op.profession === "重装" && row.profession === "TANK"));
  const always = trigger?.skillTriggerTypes.includes("ALWAYS");
  const eligible = () => deployed && validSkill && !offBoard && !isActive && !pendingActivation && now >= lockUntil - EPSILON &&
    model.kind !== "passive" && (hasEnemy() || always) && (!model.needsIncoming || lastIncoming > -Infinity);

  startKjerag();
  schedule(a.deployAt, prepareDeploy);
  schedule(a.enterAt, () => {
    entered = true;
    if (code === "mantra" && a.mantraEntrance) targets.forEach((_, index) => grantPalsy(index, 1));
    mark(EVENT.ENEMY_ENTER, "目标入场");
    if (isActive && model.executeScale) targets.forEach((_, i) => checkExecution(i, frame(i)));
    reloadAttack();
  });
  if (code === "blaze2" && a.burnBreakAt >= 0) schedule(a.burnBreakAt, () => {
    if (!hasEnemy() || ctx.enemy.elementActive) return;
    const index = targets.findIndex(target => target.alive);
    const info = addElement(targets[index], "burn", ctx.enemy.boss ? 2000 : 1000, now, ctx.enemy.boss);
    if (info) resolveElementBreak(index, "burn", info);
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
    const cost = costToActivate(oldFrame);
    if (eligible() && model.kind !== "strike") {
      if (sp >= cost - EPSILON) {
        if (!Number.isFinite(castReadyAt))
          castReadyAt = atOrAfter(Math.max(now, (Number.isFinite(readySince) ? readySince : now) + a.castDelay));
      } else castReadyAt = rate > 0 ? atOrAfter(now + (cost - sp) / rate) : Infinity;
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
      if (model.kind !== "strike") castReadyAt = atOrAfter(readySince + a.castDelay);
    }
    now = soon;

    while (queue[0]?.when <= now + EPSILON) queue.shift().task();
    if (nextIncoming <= now + EPSILON) {
      nextIncoming = snap(now + incomingPeriod);
      if (deployed && !offBoard && hasEnemy()) {
        lastIncoming = now;
        if (code === "mantra") {
          const talent = ctx.talents[0];
          const index = targets.findIndex(target => target.alive);
          if (talent && targets[index].palsyStacks > 0) {
            if (random() >= talent.params.prob) targets[index].palsyStacks--;
            deal(index, { type: "element", atk: frame(index).attrs.atk, scale: talent.params.atk_scale,
              label: talent.name, derived: true, noCrit: true });
            continue;
          }
        }
        if (code === "sbell2" && ctx.talents[1]?.params.cold)
          applyStatus(targets.find(target => target.alive), { kind: "cold", duration: ctx.talents[1].params.cold, prob: 1 });
        rt.takenDamage = true;
        rt.lastDamageAt = now;
        if (isActive && model.markedDamage) targets.find(target => target.alive).damageMark = rt.casts;
        mark(EVENT.TAKE_HIT);
        if (isActive && model.transfer && a.morphIncomingDamage > 0 && dolls.size) {
          const receiver = [...dolls].reduce((lowest, unit) => unit.hp < lowest.hp ? unit : lowest);
          damageKalton(receiver, a.morphIncomingDamage * model.transfer);
        }
        if (skill?.recovery === "INCREASE_WHEN_TAKEN_DAMAGE") gainSp(increment);
        const current = frame();
        const counters = [current.model.reflectArts ?
          { scale: current.model.reflectArts, label: skill.name + " · 反伤" } : null, current.fx.receivedArts].filter(Boolean);
        if (counters.length) {
          const index = targets.findIndex(target => target.alive);
          for (const counter of counters) deal(index, { ...counter, type: "arts", atk: current.attrs.atk,
            derived: true, noCrit: true });
        }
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
    if (castReadyAt <= now + EPSILON && eligible() && model.kind !== "strike" && sp >= costToActivate(frame()) - EPSILON) {
      requestSkill(frame());
    }
    if (nextAttack <= now + EPSILON) {
      nextAttack = Infinity;
      const current = frame();
      if (isMystic && current.specs.enabled && !offBoard && !pendingActivation) {
        const index = entered ? targets.findIndex(target => target.alive && !(target.veenUntil > now + EPSILON)) : -1;
        const ready = eligible() && model.kind === "strike" && readySince + a.castDelay <= now + EPSILON &&
          sp >= costToActivate(current) - EPSILON;
        if (index >= 0 && ready) requestSkill(current);
        else if (index >= 0) {
          mysticAttack(frame(index), index);
          nextAttack = snap(now + current.interval);
          if (isActive && model.kind === "stockAmmo" && ammunition === 0) endSkill();
        } else if (rt.energy < stockLimit + eliteStock || hasEnemy()) {
          if (rt.energy < stockLimit + eliteStock) {
            rt.energy++;
            mark("resource", "储存能量", rt.energy);
            if (skill?.recovery === "INCREASE_WHEN_ATTACK") gainSp(increment);
          }
          nextAttack = snap(now + current.interval);
        }
      } else if (ammunition > 0 && hasEnemy() && !offBoard && model.script === "ammo") {
        if (doAttack(current, {}, false)) ammunition--;
        if (ammunition <= 0) {
          nextAttack = snap(now + frame(0, false).interval);
          endSkill();
        } else nextAttack = snap(now + current.interval);
      } else if (current.fx.hunter && current.specs.enabled && !offBoard && !pendingActivation &&
          (hasEnemy() ? rt.hunterRounds === 0 : rt.hunterRounds < current.fx.hunter.limit)) {
        const hunter = current.fx.hunter;
        rt.hunterRounds = Math.min(hunter.limit, rt.hunterRounds + 1 + (rt.hunterRounds === 0 ? hunter.extra : 0));
        mark("resource", "装填", rt.hunterRounds);
        if (skill?.recovery === "INCREASE_WHEN_ATTACK") gainSp(increment);
        nextAttack = snap(now + hunter.interval);
      } else if (current.specs.enabled && hasEnemy() && !offBoard && !pendingActivation) {
        const ready = eligible() && model.kind === "strike" && (readySince + a.castDelay <= now + EPSILON) &&
          sp >= current.adjustedCost - EPSILON;
        if (ready) requestSkill(current);
        else {
          nextAttack = snap(now + current.interval);
          if (doAttack(current) && current.fx.hunter) rt.hunterRounds--;
        }
      }
    }
    for (const [index, target] of targets.entries()) {
      if (!target.alive) continue;
      for (const dot of target.dots) if (dot.next <= now + EPSILON && dot.next <= dot.end + EPSILON) {
        deal(index, dot.packet, dot.noSource ? "environment" : "operator");
        dot.next = snap(now + dot.every);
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
    firstEnd = snap(sampledFirstCast + model.impactWindow);
    firstActiveDamage = firstVolleyDamage;
  }
  return { ...stats, curve, log, composition: [...breakdown.values()], firstCast: sampledFirstCast,
    firstEnd, firstActiveDamage, firstActiveTotal, firstActiveHit, firstTotalHit, firstCycleEnd,
    activeDps: firstEnd > sampledFirstCast ? firstActiveDamage / (firstEnd - sampledFirstCast) : null,
    observedCycleDps: firstCycleEnd > sampledFirstCast ? firstCycleDamage / (firstCycleEnd - sampledFirstCast) : null,
    observedTotalCycleDps: firstCycleEnd > sampledFirstCast ? firstCycleTotal / (firstCycleEnd - sampledFirstCast) : null,
    battleDps: stats.primary / limit, eventLimit: events >= 50000 };
}

function summarizeVeen(ctx, summary, fast) {
  const setup = Math.max(ctx.assumptions.deployAt, ctx.assumptions.enterAt);
  const horizon = setup + 180 + 3 * (ctx.source?.spCost ?? 0);
  const assumptions = { ...ctx.assumptions, seconds: Math.min(1800, Math.max(ctx.assumptions.seconds, horizon)), finiteHp: false };
  const env = { ...ctx.env, external: [] };
  const normal = simulate({ ...ctx, skill: { kind: "none" }, source: null, env, assumptions }, false);
  const span = assumptions.seconds - setup;
  summary.normal = { ...summary.normal, dps: normal.primary / span, totalDps: normal.total / span };
  if (ctx.skill.kind === "unavailable") return;
  const actual = fast ? null : simulate(ctx, false);
  if (actual) Object.assign(summary, { cumulative: actual.primary, multi: actual.total, composition: actual.composition, curve: actual.curve });
  summary.usable = true;
  if (!ctx.source) {
    summary.cycleDps = summary.normal.dps;
    summary.totalCycleDps = summary.normal.totalDps;
    return;
  }
  const basis = simulate({ ...ctx, assumptions, env }, false);
  const start = basis.firstCast;
  const duration = basis.firstEnd === null ? null : basis.firstEnd - start;
  const burst = start === null ? null : combatFrame(ctx, combatRuntime({ casts: 1, theory: true, castAt: start }), start, true);
  const totalDamage = basis.firstActiveTotal;
  summary.skill = burst ? { frame: burst, atk: burst.attrs.atk, aspd: burst.attrs.aspd, interval: burst.interval,
    hit: basis.firstActiveHit, totalHit: basis.firstTotalHit, dps: basis.activeDps,
    totalDps: duration > 0 ? totalDamage / duration : null, damage: basis.firstActiveDamage, totalDamage, duration,
    rows: [], composition: [] } : null;
  Object.assign(summary, { cycleDps: basis.observedCycleDps, totalCycleDps: basis.observedTotalCycleDps,
    startup: start === null ? null : start - ctx.assumptions.deployAt,
    recharge: basis.firstCycleEnd === null || basis.firstEnd === null ? null : basis.firstCycleEnd - basis.firstEnd });
}

export const SUPPORT = Object.freeze({ verified: "已验证机制下的理论值", estimate: "含简化假设的估算值",
  unavailable: "暂不支持计算", healing: "治疗／辅助 · 无直接输出" });

export function calculate(db, config, environment, options = {}) {
  const ctx = prepareCombat(db, config, environment);
  if (ctx.error) return { status: "unavailable", messages: [ctx.error], op: ctx.op };
  const mystic = ctx.profile.code === "veen";
  const info = staticComparison(ctx, !mystic && !options.fast && environment.analysisMode !== "timeline");
  if (mystic) summarizeVeen(ctx, info, options.fast && !options.cumulative);
  const notes = [...ctx.messages];
  if (ctx.skill.kind === "unavailable") notes.push(ctx.skill.reason);
  if (mystic && ctx.source && info.skill?.dps == null && ctx.skill.kind !== "unavailable")
    notes.push("该持续接敌场景未得到完整的技能窗口。可调整目标数、部署与入场时间，查看逐帧经过");
  if (ctx.skill.kind === "instant" && !ctx.skill.impactWindow && !ctx.measuredFrames.skill && info.skill?.damage > 0)
    notes.push("瞬发动作窗口待实测，已显示单次与周期伤害。填写技能循环帧可查看该时间窗的技能 DPS");
  if (ctx.profile.code === "jaksel" && ctx.assumptions.incomingEvery > 0) notes.push("杰克的受击闪避触发攻速未计入");
  if (["sequence", "drain"].includes(ctx.skill.kind)) notes.push("技能动作及终止时点采用所列估算");

  if (info.normal.frame.fx.dots.length || info.skill?.frame.fx.dots.length) notes.push("静态持续伤害采用稳态叠层，时间轴逐次计入");
  if (info.normal.frame.fx.procs.some(proc => proc.type === "injury") && environment.analysisMode !== "timeline")
    notes.push("静态构成只显示伤害和损伤累积速率，元素爆发由时间轴结算");
  if (ctx.skill.repeatAspd) notes.push("单次技能取首次开技，全周期取技能攻速稳定后的循环");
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
  if (ctx.skill.elementAmmo && timeline?.activeDps != null) {
    const duration = timeline.firstEnd - timeline.firstCast;
    Object.assign(info.skill, { damage: timeline.firstActiveDamage, totalDamage: timeline.firstActiveTotal,
      duration, dps: timeline.activeDps, totalDps: timeline.firstActiveTotal / duration });
    info.cycleDps = timeline.observedCycleDps;
    info.totalCycleDps = timeline.observedTotalCycleDps;
  }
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
