import { EVENT, EPSILON, attackTiming, attacksInWindow, frameTime, modifier } from "./rules.mjs";
import { addBattleLayers, procPackets, safeExternalSources, startSupportedBondBuffs } from "./combat-effects.mjs";
import { combatFrame, combatRuntime, packetResults, packetsForAttack, attackPacketsForTarget } from "./operators.mjs";
import { priorityDuration, priorityImpacts, wisdelCenters, wisdelShadow } from "./priority.mjs";
import { summonOutput, timingSlots, trapImpact } from "./season-output.mjs";
import { kaltonStaticOutput } from "./morphis.mjs";
import { buildSplashVolley } from "./splash.mjs";
import { targetAmplifiedFrame } from "./support.mjs";
import { leiziCurrentPacket } from "./regulation-output.mjs";
import { requiredSkillSp, shieldImpacts, spentSkillSp, vortexImpacts } from "./specialist-output.mjs";
import { levitationDuration, targetHealthRatio } from "./extended-output.mjs";

export function estimateDuration(ctx, model, frame) {
  if (model.script && frame) return priorityDuration(frame);
  if (model.kind === "drain" && model.drainTick > 0 && model.drainRamp > 0) {
    let elapsed = 0;
    let lost = 0;
    while (lost < 1 && elapsed < 120) {
      elapsed += model.drainTick;
      lost += model.drainPeak * Math.min(1, elapsed / model.drainRamp) * model.drainTick;
    }
    const deathDelay = ctx.talents[1]?.params["surtr_t_2[withdraw].interval"] ?? 0;
    return frameTime(elapsed + deathDelay, ctx.assumptions.fps);
  }
  return model.duration > 0 ? frameTime(model.duration, ctx.assumptions.fps) : model.duration;
}

function regularAttackRate(frame) {
  const hunter = frame.fx.hunter;
  const rate = frame.timing.perSecond;
  if (!hunter) return rate;
  const rounds = hunter.extra + 1;
  return rounds / (rounds * frame.interval + frameTime(hunter.interval, frame.assumption.fps));
}

export function skillRecovery(source, frame, first = false) {
  if (!source || frame.adjustedCost === 0) return { time: 0, type: "none" };
  const ctx = frame.ctx;
  const cost = first ? requiredSkillSp(ctx, frame.adjustedCost) : spentSkillSp(ctx, frame.adjustedCost);
  let states = [[1, 0]];
  if (!first) {
    for (const item of frame.fx.skillEndSp) states = states.flatMap(([prob, sp]) => [
      [prob * item.prob, sp + item.amount], [prob * (1 - item.prob), sp],
    ]);
  } else if (frame.fx.deploySpRange) {
    const [lower, upper] = frame.fx.deploySpRange;
    states = Array.from({ length: upper - lower }, (_, i) => [1 / (upper - lower), lower + i]);
  }
  const upfront = first ? source.initialSp + frame.fx.initialSp :
    ctx.profile.code === "chyue" ? ctx.moduleBase.sp ?? 0 : 0;
  const needed = states.reduce((sum, [prob, sp]) => sum + prob * Math.max(0, cost - upfront - sp), 0);
  const increment = source.spIncrement > 0 ? source.spIncrement : 1;
  const attackRate = frame.specs.enabled ? regularAttackRate(frame) : 0;
  const recurring = frame.fx.periodicSp;
  const talentProc = frame.fx.logosProc;
  const additional = (frame.fx.spPerAttack ?? 0) + (talentProc?.count ?? 0) * (talentProc?.prob ?? 0) * (talentProc?.grantsSp ?? 0);
  switch (source.recovery) {
    case "INCREASE_WITH_TIME": {
      const rate = frame.attrs.sp * increment + additional * attackRate;
      return { time: needed === 0 ? 0 : rate > 0 ? needed / rate : Infinity, type: "time" };
    }
    case "INCREASE_WHEN_ATTACK": {
      const rate = attackRate * (increment + (frame.fx.extraAttackSp ?? 0)) + (recurring ? recurring.amount / recurring.every : 0);
      let time = needed === 0 ? 0 : rate > 0 ? needed / rate : Infinity;
      const incoming = frame.assumption.incomingEvery;
      if (first && frame.fx.shieldSp && incoming > 0 && time > incoming) {
        time = needed <= frame.fx.shieldSp ? incoming : Math.max(incoming, rate > 0 ? (needed - frame.fx.shieldSp) / rate : Infinity);
      }
      return { time, type: "attack" };
    }
    case "INCREASE_WHEN_TAKEN_DAMAGE": return { time: needed === 0 ? 0 :
      frame.assumption.incomingEvery > 0 ? needed / increment * frame.assumption.incomingEvery : Infinity, type: "hit" };
    default: return { time: Infinity, type: "unsupported" };
  }
}

const sumHp = rows => rows.reduce((sum, row) => sum + (row.type === "injury" ? 0 : row.amount), 0);

export function staticHits(frame, options = {}) {
  const description = packetsForAttack(frame, options);
  const rows = [];
  const allRows = [];
  const targetHits = [];
  const uniformRows = [];
  if (frame.ctx.profile.code === "wisdel" && frame.enemy.airborne && !frame.model.airborneAttack && !options.nonAttack)
    return { hit: 0, totalHit: 0, rows, allRows, targetHits };
  const volley = buildSplashVolley(frame, description, Array.from({ length: description.count }, (_, i) => i), { options });
  const centers = !volley && frame.model.extraShocks ? wisdelCenters(frame, description.count) : [];
  for (let target = 0; target < description.count; target++) {
    const packets = volley?.receivers.get(target) ?? attackPacketsForTarget(frame, description, options, target, centers);
    if (packets.length && description.extraHit > 0) packets.push({ ...description.packet, weight: description.extraHit });
    const perTarget = [];
    const debuffRate = target === 0 ? frame.model.resDebuffRate : 0;
    const targetFrame = targetAmplifiedFrame(frame, target);
    const atTarget = debuffRate ? { ...targetFrame, damageEffects: { ...targetFrame.damageEffects,
      resMods: [...targetFrame.damageEffects.resMods, modifier("res", "scale", debuffRate, frame.source.name, frame.op.source)] } } : targetFrame;
    let resolved = atTarget;
    const append = packet => packetResults(resolved, packet);
    const beforeHit = options.nonAttack ? [] : procPackets(frame, EVENT.HIT, null, undefined, proc => proc.beforeHit);
    let coldLayers = 0;
    let degenMarkChance = 0;
    for (const packet of packets) {
      if (frame.ctx.profile.code === "gnosis" && (!packet.nonAttack || frame.model.coldPulse) && !packet.derived) {
        coldLayers += frame.model.coldPulse ? frame.fx.chargeRequired ?? 1 : 1;
        const alreadyCold = frame.enemy.status === "cold" ? 1 : 0;
        const frozen = !frame.enemy.frozenImmune && (frame.enemy.status === "frozen" || coldLayers + alreadyCold >= 2);
        const condition = frozen ? "frozen" : "cold";
        resolved = combatFrame(frame.ctx, frame.ctx.rt, frame.ctx.time, frame.ctx.skillActive, { ...frame.enemy, status: condition });
        resolved = targetAmplifiedFrame(resolved, target);
      }
      if (!packet.derived) for (const extra of beforeHit) {
        perTarget.push(...append({ ...extra, weight: extra.weight * (packet.weight ?? 1) }));
      }
      const outcomes = append(frame.fx.degen ? { ...packet, degenMarkChance } : packet);
      if (frame.fx.degen && !packet.derived && !packet.noCrit && outcomes.some(row => row.degenProc))
        degenMarkChance += (1 - degenMarkChance) * (packet.guaranteedCrit ? 1 : frame.fx.degen.prob);
      for (const result of outcomes) {
        perTarget.push(result);
        if (!(result.amount > 0)) continue;
        if (packet.injuryRatio) perTarget.push(...append({ type: "injury", fixed: result.amount * packet.injuryRatio,
          injuryKind: packet.injuryKind ?? "burn", label: packet.label + " · 损伤", derived: true, noCrit: true }));
        if (options.label === "旧日残影" && frame.ctx.moduleBase.ep_damage_ratio) perTarget.push(...append({
          type: "injury", fixed: result.amount * frame.ctx.moduleBase.ep_damage_ratio, injuryKind: "dark",
          label: frame.ctx.armor.name, derived: true, noCrit: true,
        }));
        const events = packet.nonAttack ? [EVENT.DAMAGE] : [EVENT.HIT, EVENT.DAMAGE];
        for (const event of events) for (const extra of procPackets(frame, event, result, undefined, proc => !proc.beforeHit)) {
          const sub = append(extra);
          if (extra.uniform) uniformRows.push(...sub);
          else if (extra.spread) for (let j = 1; j < frame.enemy.targets; j++) allRows.push(...sub);
          else if (extra.adjacent) allRows.push(...sub);
          else perTarget.push(...sub);
        }
      }
    }
    if (packets.length && frame.model.leiziCurrent && !options.nonAttack && !frame.enemy.airborne && frame.assumption.leiziCurrentHits)
      perTarget.push(...append({ ...leiziCurrentPacket(frame), weight: frame.assumption.leiziCurrentHits * frame.assumption.leiziCurrentRepeats }));
    if (target === 0) {
      for (const extra of (options.nonAttack ? [] : procPackets(frame, EVENT.ATTACK, null))) {
        perTarget.push(...append(extra));
        if (extra.aoe) for (let i = 1; i < frame.enemy.targets; i++) allRows.push(...append(extra));
      }
      rows.push(...perTarget);
    }
    allRows.push(...perTarget);
    targetHits.push(packets.reduce((sum, packet) => sum + (packet.derived ? 0 : packet.weight ?? 1), 0));
  }
  allRows.push(...uniformRows);
  rows.push(...uniformRows.map(row => ({ ...row, amount: row.amount / frame.enemy.targets, weight: row.weight / frame.enemy.targets })));
  return { hit: sumHp(rows), totalHit: sumHp(allRows), rows, allRows, targetHits };
}

function staticDots(frame, hits, interval) {
  const rows = [];
  if (!(interval > 0 && Number.isFinite(interval))) return rows;
  for (const [index, count] of hits.targetHits.entries()) {
    for (const dot of frame.fx.dots) {
      const related = dot.key === "iberia" ? frame.fx.dots.find(other => other.key === "bluep" || other.key === "thorns") : null;
      const triggerRate = count / interval + (related ? Math.min(1, related.duration * count / interval) / related.every : 0);
      const layers = Math.min(dot.cap, dot.duration * triggerRate);
      const packet = { type: "arts", atk: frame.attrs.atk, scale: dot.scale, fixed: dot.fixed,
        noSource: dot.noSource, loss: dot.loss, label: dot.label, source: dot.noSource ? "无来源" : frame.op.name, noCrit: true, derived: true };
      const amount = sumHp(packetResults(frame, packet)) * layers / dot.every;
      rows.push({ type: "arts", amount, label: dot.label, index, period: true });
    }
  }
  return rows;
}

function leiziThunderRows(frame, weight) {
  const { name, scale, every } = frame.fx.leiziThunder;
  const packet = { type: "arts", atk: frame.attrs.atk, scale, label: name, source: frame.op.name,
    derived: true, noCrit: true, weight: weight ?? 0.1 / every };
  return Array.from({ length: frame.enemy.targets }, (_, index) => packetResults(targetAmplifiedFrame(frame, index), packet)[0]);
}

function attackSummary(frame, enabled = frame.specs.enabled) {
  const hits = enabled ? staticHits(frame) : { hit: 0, totalHit: 0, rows: [], allRows: [], targetHits: [] };
  const rate = regularAttackRate(frame);
  const dots = staticDots(frame, hits, 1 / rate);
  if (frame.fx.leiziThunder) leiziThunderRows(frame).forEach((row, index) => dots.push({ ...row, index }));
  const dot = dots.filter(row => row.index === 0).reduce((sum, row) => sum + row.amount, 0);
  const direct = hits.allRows.map(row => ({ ...row, amount: row.amount * rate }));
  const dps = hits.hit * rate + dot;
  return { ...hits, atk: frame.attrs.atk, aspd: frame.attrs.aspd, interval: frame.interval,
    dps, totalDps: hits.totalHit * rate + sumHp(dots), dots, composition: [...direct, ...dots], frame };
}

function scriptedSummary(ctx, frame, duration) {
  const model = frame.model;
  const rage = model.script === "waves" ? ctx.talents[0]?.params : null;
  const steps = priorityImpacts(frame).map(options => {
    if (!rage?.arcane_step) return staticHits(frame, options);
    const build = Math.max(0, 1 + Math.floor((options.at - rage.arcane_idle_delay) / rage.arcane_step_interval + EPSILON));
    const wave = combatFrame(ctx, { ...frame.ctx.rt, talulahRage: build }, frame.ctx.time + options.at, true);
    return staticHits(wave, { ...options, atk: frame.attrs.atk });
  });
  const impact = steps[0];
  if (model.opening) steps.push(staticHits(frame, model.opening));
  const rows = steps.flatMap(step => step.rows);
  const allRows = steps.flatMap(step => step.allRows);
  const lingering = model.script === "slashes" ? attackSummary(combatFrame(ctx,
    { ...frame.ctx.rt, slashing: false }, frame.ctx.time + model.slashCount * model.slashEvery, true)) : null;
  const lingerSeconds = lingering ? model.duration : 0;
  const lingerAttacks = lingering?.frame.specs.enabled ?
    attacksInWindow(lingerSeconds, ctx.assumptions.firstAttack, lingering.frame.timing.frames, ctx.assumptions.fps) : 0;
  const difference = lingerAttacks - lingerSeconds * (lingering?.frame.timing.perSecond ?? 0);
  const damage = sumHp(rows) + lingerSeconds * (lingering?.dps ?? 0) + difference * (lingering?.hit ?? 0);
  const totalDamage = sumHp(allRows) + lingerSeconds * (lingering?.totalDps ?? 0) + difference * (lingering?.totalHit ?? 0);
  return { atk: frame.attrs.atk, aspd: frame.attrs.aspd, interval: frame.interval, hit: impact?.hit ?? 0,
    totalHit: impact?.totalHit ?? 0, dps: damage / duration, totalDps: totalDamage / duration,
    damage, totalDamage, duration, impacts: steps.length, rows: [...rows, ...(lingering?.rows ?? [])],
    composition: [...allRows.map(row => ({ ...row, amount: row.amount / duration })),
      ...(lingering?.composition ?? []).map(row => ({ ...row, amount: row.amount * lingerSeconds / duration }))], frame,
    followupAtk: lingering?.atk, followupTiming: lingering?.frame.specs.enabled ? lingering.frame.timing : null };
}

function reactiveSummary(frame) {
  const { model, assumption } = frame;
  const incoming = assumption.incomingEvery;
  const chance = incoming > 0 ? Math.min(1, model.duration / incoming) : 0;
  const overlap = Math.min(model.duration, incoming);
  const duration = incoming > 0 ? model.duration - chance * (model.duration - overlap / 2) : model.duration;
  const pulse = staticHits(frame, { type: "arts", hits: 1, scale: model.counterScale, targets: "all", nonAttack: true });
  const damage = pulse.hit * chance;
  const totalDamage = pulse.totalHit * chance;
  return { atk: frame.attrs.atk, aspd: frame.attrs.aspd, interval: frame.interval,
    hit: chance > 0 ? pulse.hit : 0, totalHit: chance > 0 ? pulse.totalHit : 0,
    dps: damage / duration, totalDps: totalDamage / duration, damage, totalDamage, duration,
    rows: chance > 0 ? pulse.rows : [], counterChance: chance,
    composition: pulse.allRows.map(row => ({ ...row, amount: row.amount * chance / duration })), frame };
}

function discreteAttackWindow(ctx, frame, duration) {
  const rows = [];
  const allRows = [];
  let first;
  let attacks = 0;
  const start = frame.ctx.time;
  let birdFrailUntil = 0;
  const thunder = frame.fx.leiziThunder;
  for (let offset = frameTime((frame.model.scatter ?? frame.model.attackDelay ?? 0) + ctx.assumptions.firstAttack, ctx.assumptions.fps); offset < duration - EPSILON;) {
    const openingStacks = ctx.assumptions.leiziOpeningStacks && frame.model.opening ? ctx.assumptions.leiziTiles : 0;
    const leiziStacks = thunder ? openingStacks + Math.floor((offset + EPSILON) / thunder.every) * ctx.assumptions.leiziTiles / 10 : 0;
    const runtime = { ...frame.ctx.rt, skillAttacks: attacks, defStackCount: attacks + 1, droneStacks: attacks, birdFrailUntil, leiziStacks };
    const step = combatFrame(ctx, runtime, start + offset, true);
    const hit = staticHits(step);
    if (step.model.birdFrail) birdFrailUntil = start + offset + step.model.fragileTime;
    first ??= hit;
    rows.push(...hit.rows);
    allRows.push(...hit.allRows);
    offset = frameTime(offset + step.interval, ctx.assumptions.fps);
    attacks++;
  }
  if (thunder) {
    const ticks = timingSlots(duration, thunder.every, thunder.every, ctx.assumptions.fps);
    for (const at of ticks) {
      const openingStacks = ctx.assumptions.leiziOpeningStacks && frame.model.opening ? ctx.assumptions.leiziTiles : 0;
      const leiziStacks = openingStacks + (Math.round(at / thunder.every) - 1) * ctx.assumptions.leiziTiles / 10;
      const step = combatFrame(ctx, { ...frame.ctx.rt, leiziStacks }, start + at, true);
      const bolt = leiziThunderRows(step, 0.1);
      rows.push(bolt[0]);
      allRows.push(...bolt);
    }
  }
  return { hit: first?.hit ?? 0, totalHit: first?.totalHit ?? 0, rows, allRows, attacks };
}

function summonHits(ctx, frame, duration) {
  const unit = summonOutput(ctx, frame.model);
  if (!unit) return [];
  const timing = attackTiming(unit.interval, unit.aspd, { fps: ctx.assumptions.fps });
  const attacks = unit.hits || timingSlots(Math.min(unit.life, duration), timing.seconds, ctx.assumptions.firstAttack, ctx.assumptions.fps).length;
  const packet = { type: unit.type, atk: unit.atk, scale: unit.scale, label: unit.name, noSource: true, source: unit.name };
  const withDebuff = unit.debuff ? { ...frame, damageEffects: { ...frame.damageEffects, defMods: [...frame.damageEffects.defMods,
    modifier("def", "scale", unit.debuff.rate, "弱点速记", frame.op.source)] } } : frame;
  return Array.from({ length: attacks }, (_, index) => packetResults(index > 0 ? withDebuff : frame, packet)).flat();
}

function burstSummary(ctx, frame, duration) {
  const kind = frame.model.kind;
  const model = frame.model;
  if (kind === "stockAmmo" || frame.model.mystic || kind === "unavailable" || kind === "none" || ctx.profile.mode === "complex" || ctx.profile.mode === "healing") return null;
  if (model.script) return scriptedSummary(ctx, frame, duration);
  if (kind === "reactive") return reactiveSummary(frame);
  const opening = model.opening ? staticHits(frame, model.opening) : { hit: 0, totalHit: 0, rows: [], allRows: [] };
  if (kind === "instant" || kind === "strike" || kind === "sequence") {
    const initialFloat = kind === "sequence" && model.sequence[0]?.hitStatus?.kind === "levitate" ?
      levitationDuration(frame.enemy, model.sequence[0].hitStatus) : 0;
    const all = kind === "sequence" ? model.sequence.map((step, index) => {
      const lifted = index > 0 && step.at < initialFloat - EPSILON;
      const segment = lifted ? combatFrame(ctx, frame.ctx.rt, frame.ctx.time + step.at, true, { ...frame.enemy, airborne: true }) : frame;
      return staticHits(segment, step);
    }) :
      model.noDamage ? [] : [staticHits(frame, model.trap ? trapImpact(ctx, frame.ctx.rt.casts === 1 ? Math.min(3, ctx.assumptions.initialEnergy) +
        Number((ctx.enemy.elite || ctx.enemy.boss) && ctx.assumptions.initialEnergy > 3) : 0) :
        { nonAttack: kind === "instant" && !model.writerCycle && !model.notes && !model.chongLift })];
    const token = summonHits(ctx, frame, duration);
    if (token.length) all.push({ hit: sumHp(token), totalHit: sumHp(token), rows: token, allRows: token });
    if (model.opening) all.push(opening);
    const hit = all.reduce((sum, step) => sum + step.hit, 0);
    const total = all.reduce((sum, step) => sum + step.totalHit, 0);
    const shield = shieldImpacts(frame).map(step => staticHits(frame, step));
    const damage = hit + shield.reduce((sum, step) => sum + step.hit, 0);
    const totalDamage = total + shield.reduce((sum, step) => sum + step.totalHit, 0);
    const active = kind === "strike" ? model.shield ? duration : frame.interval : kind === "sequence" ? duration : 0;
    const dpsWindow = model.impactWindow ?? (kind === "instant" ? ctx.measuredFrames.skill / ctx.assumptions.fps : active);
    return { atk: frame.attrs.atk, aspd: frame.attrs.aspd, interval: frame.interval, hit, totalHit: total,
      dps: dpsWindow > 0 ? damage / dpsWindow : null, totalDps: dpsWindow > 0 ? totalDamage / dpsWindow : null, dpsWindow,
      damage, totalDamage, duration: active, rows: [...all, ...shield].flatMap(step => step.rows),
      composition: [...all, ...shield].flatMap(step => step.allRows).map(row => ({ ...row, amount: row.amount / (dpsWindow || 1) })), frame };
  }
  const result = attackSummary(frame);
  const active = model.kind === "permanent" || duration < 0 ? Infinity : duration;
  const hasWindow = Number.isFinite(active) && frame.specs.enabled;
  const firstAttack = ctx.assumptions.firstAttack;
  const varying = hasWindow && model.changingAttack ? discreteAttackWindow(ctx, frame, active) : null;
  const attacks = varying?.attacks ?? (hasWindow ? attacksInWindow(active, firstAttack, frame.timing.frames, ctx.assumptions.fps) : null);
  const difference = hasWindow ? attacks - active * frame.timing.perSecond : 0;
  let extraDamage = difference * result.hit;
  let totalExtraDamage = difference * result.totalHit;
  if (varying) {
    result.hit = varying.hit;
    result.totalHit = varying.totalHit;
    result.rows = varying.rows;
    result.dps = sumHp(varying.rows) / active;
    result.totalDps = sumHp(varying.allRows) / active;
    result.composition = varying.allRows.map(row => ({ ...row, amount: row.amount / active }));
    extraDamage = 0;
    totalExtraDamage = 0;
  }
  if (model.overloadScale && duration > 0) {
    const half = frameTime(duration / 2, ctx.assumptions.fps);
    const overload = attackSummary(combatFrame(ctx, frame.ctx.rt, (frame.ctx.rt.castAt ?? frame.ctx.time) + half, true));
    if (hasWindow) {
      const before = attacksInWindow(half, firstAttack, frame.timing.frames, ctx.assumptions.fps);
      const after = attacks - before;
      const firstDifference = before - half * frame.timing.perSecond;
      const secondDifference = after - (active - half) * overload.frame.timing.perSecond;
      extraDamage = firstDifference * result.hit + secondDifference * overload.hit;
      totalExtraDamage = firstDifference * result.totalHit + secondDifference * overload.totalHit;
    }
    result.hitPhases = [
      { name: "前半段", hit: result.hit, total: result.totalHit, intervalFrames: frame.timing.frames },
      { name: "过载 · 四发期望", hit: overload.hit, total: overload.totalHit, intervalFrames: overload.frame.timing.frames },
    ];
    result.dps = (result.dps + overload.dps) / 2;
    result.totalDps = (result.totalDps + overload.totalDps) / 2;
    result.rows.push(...overload.rows);
    result.composition = [...result.composition, ...overload.composition].map(row => ({ ...row, amount: row.amount / 2 }));
  }
  if (model.tick) {
    const pulse = staticHits(frame, model.tick);
    const overlap = !model.tick.noOverlap && ctx.assumptions.summonOverlap ? 1 + Math.min(15, duration) / duration : 1;
    result.hit = pulse.hit;
    result.totalHit = pulse.totalHit;
    const start = model.tick.every + (model.scatter ?? (model.groundBurn ? firstAttack : 0));
    const rate = model.tick.noOverlap ? timingSlots(active, model.tick.every, start, ctx.assumptions.fps).length / active : overlap / model.tick.every;
    result.dps += pulse.hit * rate;
    result.totalDps += pulse.totalHit * rate;
    result.rows.push(...pulse.rows);
    result.composition.push(...pulse.allRows.map(row => ({ ...row, amount: row.amount * rate })));
  }
  if (duration > 0 && Number.isFinite(duration)) {
    const pulses = [model.prelude, model.closing].filter(Boolean).map(options => staticHits(frame, options));
    if (model.thresholdHit && targetHealthRatio(frame.ctx) < model.thresholdHit.ratio)
      pulses.push(staticHits(frame, { type: "physical", scale: model.thresholdHit.scale * frame.fx.atkMultiplier,
        hits: 1, targets: "all", nonAttack: true, label: ctx.source.name + " · 低血追击" }));
    if (model.markedDamage && (attacks || ctx.assumptions.incomingEvery > 0)) {
      const first = Math.min(attacks ? firstAttack : Infinity, ctx.assumptions.incomingEvery || Infinity);
      const pulsesCount = timingSlots(active, 1, Math.max(1, Math.ceil(first - EPSILON)), ctx.assumptions.fps).length;
      const victims = attacks ? frame.specs.targets : 1;
      if (pulsesCount) pulses.push(staticHits(frame, { type: "true", fixed: model.markedDamage,
        hits: pulsesCount, targets: victims, nonAttack: true, noSource: true, derived: true, label: "死境硝烟 · 真伤" }));
    }
    for (const step of vortexImpacts(frame)) {
      const pulse = staticHits(frame, step);
      const injury = packetResults(frame, { type: "injury", fixed: model.vortex.injury,
        injuryKind: "water", noCrit: true, label: step.label + " · 侵蚀损伤" });
      pulse.rows = [...pulse.rows, ...injury];
      pulse.allRows = [...pulse.allRows, ...Array.from({ length: ctx.enemy.targets }, () => injury).flat()];
      pulses.push(pulse);
    }
    const token = summonHits(ctx, frame, duration);
    if (token.length) pulses.push({ hit: sumHp(token), totalHit: sumHp(token), rows: token, allRows: token });
    if (model.neuro) {
      const neuro = model.neuro;
      const grants = Math.min(neuro.triggers, 1 + ctx.assumptions.teamCasts);
      const carried = frame.ctx.rt.casts > 1 && ctx.assumptions.incomingEvery === 0 ?
        neuro.cap : Number(ctx.assumptions.mantraEntrance);
      const excess = Math.max(0, grants * neuro.grant + carried - neuro.cap);
      const waves = Math.min(excess, timingSlots(duration, neuro.every, 0, ctx.assumptions.fps).length);
      const victims = Math.min(ctx.enemy.targets, neuro.jump + 1);
      if (waves) pulses.push(staticHits(frame, { type: "element", scale: neuro.scale, targets: victims,
        hits: waves * victims, nonAttack: true, label: "无言为真 · 麻痹溢出" }));
    }
    for (const pulse of pulses) {
      result.dps += pulse.hit / duration;
      result.totalDps += pulse.totalHit / duration;
      result.rows.push(...pulse.rows);
      result.composition.push(...pulse.allRows.map(row => ({ ...row, amount: row.amount / duration })));
    }
  }
  if (model.opening && duration > 0) {
    result.dps += opening.hit / duration;
    result.totalDps += opening.totalHit / duration;
    result.rows.push(...opening.rows);
    result.composition.push(...opening.allRows.map(row => ({ ...row, amount: row.amount / duration })));
  }
  if (model.reflectArts && ctx.assumptions.incomingEvery > 0) {
    const entries = [{ scale: model.reflectArts, label: ctx.source.name + " · 反伤" }, frame.fx.receivedArts].filter(Boolean);
    for (const counter of entries) {
      const amount = sumHp(packetResults(frame, { ...counter, type: "arts", atk: frame.attrs.atk,
        noCrit: true, derived: true })) / ctx.assumptions.incomingEvery;
      result.dps += amount;
      result.totalDps += amount;
      result.composition.push({ type: "arts", amount, label: counter.label });
    }
  }
  if (model.reflect && ctx.assumptions.incomingEvery > 0 && ctx.assumptions.incomingPhysical) {
    const counter = { type: "physical", atk: frame.attrs.def, scale: model.reflect, label: "泡泡 · 反伤", noCrit: true };
    const reflected = sumHp(packetResults(frame, counter)) / ctx.assumptions.incomingEvery;
    result.dps += reflected;
    result.totalDps += reflected;
    result.composition.push({ type: "physical", amount: reflected, label: counter.label });
  }
  const token = kaltonStaticOutput(frame, active);
  if (token) {
    result.dps += token.row.amount;
    result.totalDps += token.row.amount;
    result.composition.push(token.row);
    if (Number.isFinite(active)) {
      extraDamage += token.damage - token.row.amount * active;
      totalExtraDamage += token.damage - token.row.amount * active;
    }
  }
  return { ...result, damage: Number.isFinite(active) ? result.dps * active + extraDamage : null,
    totalDamage: Number.isFinite(active) ? result.totalDps * active + totalExtraDamage : null,
    duration: active, impacts: attacks };
}

function integrateStatic(windows, until) {
  let primary = 0;
  let total = 0;
  for (const entry of windows) {
    const length = Math.max(0, Math.min(until, entry.end) - entry.start);
    primary += length * entry.primary;
    total += length * entry.total;
    if (entry.at !== undefined && until >= entry.at) {
      primary += entry.amount;
      total += entry.totalAmount;
    }
  }
  return { primary, total };
}

function makeStaticWindows(ctx, normal, skill, followups, warmup, recharge, recovered = normal, steadyRecharge = recharge) {
  const seconds = ctx.assumptions.seconds;
  const windows = [];
  const add = (start, end, profile) => {
    const finite = profile.duration > 0 && Number.isFinite(profile.duration) && Number.isFinite(profile.damage);
    windows.push({ start, end, primary: finite ? profile.damage / profile.duration : profile.dps ?? 0,
      total: finite ? profile.totalDamage / profile.duration : profile.totalDps ?? 0 });
  };
  if (!skill || !Number.isFinite(warmup)) {
    add(0, seconds, normal);
    return windows;
  }
  const type = ctx.skill.kind;
  const chant = ctx.skill.aglnaGlide ? ctx.skill.startAnimation : 0;
  add(0, Math.max(0, warmup - chant), normal);
  let time = warmup;
  let iteration = 0;
  while (time <= seconds + EPSILON && iteration < 30000) {
    const current = followups[Math.min(iteration - 1, followups.length - 1)] ?? skill;
    if (type === "instant" || current.duration === 0) {
      windows.push({ at: time, start: time, end: time, primary: 0, total: 0,
        amount: current.damage, totalAmount: current.totalDamage });
    } else {
      add(time, time + current.duration, current);
      time += current.duration;
    }
    if (type === "drain" || current.frame.model.withdrawOnEnd || !Number.isFinite(time)) break;
    if (type === "passive") {
      add(time, seconds, normal);
      break;
    }
    const pause = Math.max(0, current.frame.model.postStun ?? 0);
    const transformed = !ctx.skill.chongThreshold || iteration + 1 >= ctx.skill.chongThreshold;
    const refill = transformed ? steadyRecharge : recharge;
    const wait = Math.max(type === "instant" ? 0.05 : 0, refill,
      current.frame.source?.recovery === "INCREASE_WHEN_ATTACK" ? pause + refill : pause);
    add(time + pause, time + Math.max(pause, wait - chant), transformed ? recovered : normal);
    time += wait;
    iteration++;
  }
  return windows;
}

export function staticComparison(ctx, withCurve = true) {
  const time = ctx.assumptions.deployAt + ctx.assumptions.snapshot;
  const normalRuntime = combatRuntime({ theory: true, offAt: ctx.assumptions.deployAt,
    defStackCount: ctx.profile.code === "demetr" ? ctx.talents[0]?.params["attack@limited_stack_cnt"] : undefined,
    firstHitAt: Math.max(ctx.assumptions.deployAt, ctx.assumptions.enterAt) + frameTime(ctx.assumptions.firstAttack, ctx.assumptions.fps) });
  addBattleLayers(ctx, normalRuntime, EVENT.DEPLOY);
  startSupportedBondBuffs(ctx, normalRuntime, ctx.assumptions.deployAt, true);
  if (ctx.assumptions.snapshot > 0) {
    const start = combatFrame(ctx, normalRuntime, ctx.assumptions.deployAt);
    if (start.specs.enabled) normalRuntime.attacks = Math.floor(ctx.assumptions.snapshot * start.timing.perSecond + EPSILON);
  }
  const normalFrame = combatFrame(ctx, normalRuntime, time, false);
  const normal = attackSummary(normalFrame);
  const kaltons = kaltonStaticOutput(normalFrame);
  if (kaltons) {
    normal.dps += kaltons.row.amount;
    normal.totalDps += kaltons.row.amount;
    normal.composition.push(kaltons.row);
  }
  const modeled = !["none", "unavailable"].includes(ctx.skill.kind) &&
    !["healing", "complex"].includes(ctx.profile.mode);
  const first = modeled ? skillRecovery(ctx.source, normalFrame, true).time : null;
  const startup = ctx.skill.kind === "passive" ? 0 :
    first === null ? null : first + ctx.assumptions.castDelay + (ctx.skill.startAnimation ?? 0);
  const refill = modeled ? skillRecovery(ctx.source, normalFrame).time : null;
  const chant = ctx.skill.aglnaGlide ? ctx.skill.startAnimation : 0;
  const recharge = refill === null ? null : refill + ctx.assumptions.castDelay + chant;
  function skillWindow(casts, wait) {
    const idle = Number.isFinite(wait) ? wait : ctx.assumptions.snapshot;
    const usesElapsed = ["fartth", "vulpis"].includes(ctx.profile.code);
    const castAt = ["mlynar", "leizi2"].includes(ctx.profile.code) ? ctx.assumptions.deployAt + idle :
      usesElapsed ? Math.max(time, ctx.assumptions.deployAt + idle) : time;
    const rt = combatRuntime({ ...normalRuntime, casts, castAt, skillAttacks: 0, defStackCount: undefined, slashing: ctx.skill.script === "slashes",
      idleLock: idle, bondDelta: { ...normalRuntime.bondDelta }, traitCounters: { ...normalRuntime.traitCounters } });
    if (ctx.skill.kind !== "passive") {
      addBattleLayers(ctx, rt, EVENT.SKILL_START);
      startSupportedBondBuffs(ctx, rt, castAt);
    }
    const frame = combatFrame(ctx, rt, castAt, true);
    return burstSummary(ctx, frame, estimateDuration(ctx, frame.model, frame));
  }
  const skill = modeled ? skillWindow(1, startup) : null;
  const repeat = ctx.skill.chongThreshold || ctx.skill.deliveryScale || ctx.skill.second || ctx.skill.repeat || ctx.skill.repeatAspd || ctx.skill.trap || ctx.skill.neuro || ["mlynar", "leizi2"].includes(ctx.profile.code);
  const followups = skill && repeat ? Array.from({ length: ctx.skill.chongThreshold ?? ctx.skill.repeatCap ?? 1 }, (_, index) => skillWindow(index + 2, recharge)) : [];
  let recovered = normal;
  let steadyRecharge = recharge;
  if (ctx.skill.chongThreshold) {
    const transformed = combatFrame(ctx, { ...normalRuntime, casts: ctx.skill.chongThreshold }, time);
    recovered = attackSummary(transformed);
    steadyRecharge = skillRecovery(ctx.source, transformed).time + ctx.assumptions.castDelay;
  }
  if (skill?.counterChance > 0 && Number.isFinite(recharge) && recharge > 0) {
    const boosted = attackSummary(combatFrame(ctx, { ...normalRuntime,
      counterStacks: [time + ctx.skill.stackTime] }, time, false));
    const share = skill.counterChance * Math.min(recharge, ctx.skill.stackTime) / recharge;
    recovered = { ...normal, dps: normal.dps + share * (boosted.dps - normal.dps),
      totalDps: normal.totalDps + share * (boosted.totalDps - normal.totalDps) };
  }
  const shadow = wisdelShadow(ctx);
  if (shadow) {
    const perUnit = sumHp(packetResults(normalFrame, { type: "arts", fixed: shadow.atk, noSource: true, label: shadow.name })) /
      (shadow.cost - (shadow.minSp + shadow.maxSp - 1) / 2);
    const limit = ctx.assumptions.wisdelSummons;
    const deployed = Math.min(limit, Number(ctx.state.phase >= 2));
    const firstCount = Math.min(limit, deployed + (ctx.skill.summons ?? 0));
    const summonRates = (summary, count) => {
      if (!summary || !count) return summary;
      const total = count * perUnit;
      const primary = total / ctx.enemy.targets;
      summary.dps = (summary.dps ?? 0) + primary;
      summary.totalDps = (summary.totalDps ?? 0) + total;
      if (Number.isFinite(summary.duration) && summary.duration > 0) {
        summary.damage += primary * summary.duration;
        summary.totalDamage += total * summary.duration;
      }
      summary.composition = [...summary.composition, { type: "arts", label: shadow.name, amount: total }];
      return summary;
    };
    if (ctx.skill.summons && skill) {
      followups.push(summonRates(skillWindow(2, recharge), limit));
      recovered = summonRates({ ...normal }, limit);
    }
    summonRates(skill, firstCount);
    summonRates(normal, deployed);
  }
  let cycleDps = !ctx.source ? normal.dps : null;
  let totalCycleDps = !ctx.source ? normal.totalDps : null;
  const hasOutput = ctx.profile.enabled || ctx.profile.mode === "dormant" || ctx.profile.mode === "healing";
  const steadySkill = followups.at(-1) ?? null;
  if (skill) {
    if (!Number.isFinite(startup) || ctx.skill.kind === "passive") {
      cycleDps = ctx.skill.timbre ? skill.dps : normal.dps;
      totalCycleDps = ctx.skill.timbre ? skill.totalDps : normal.totalDps;
    } else if (ctx.skill.kind !== "drain" && !skill.frame.model.withdrawOnEnd && !ctx.skill.elementAmmo) {
      const steady = steadySkill ?? skill;
      if (!Number.isFinite(steady.duration)) {
        cycleDps = steady.dps;
        totalCycleDps = steady.totalDps;
      } else if (Number.isFinite(steadyRecharge)) {
        const pause = steady.frame.model.postStun ?? 0;
        const recovery = ctx.source.recovery === "INCREASE_WHEN_ATTACK" ? steadyRecharge + pause : Math.max(steadyRecharge, pause);
        const cycleTime = recovery + steady.duration;
        const writer = ctx.skill.writerCycle ? summonOutput(ctx, steady.frame.model) : null;
        const writerDamage = writer ? sumHp(summonHits(ctx, steady.frame, steady.duration)) : 0;
        const delta = writer ? writerDamage * (1 / (writer.life + writer.redeploy) - 1 / cycleTime) : 0;
        const attackable = Math.max(0, recovery - pause - chant);
        cycleDps = cycleTime > 0 ? (recovered.dps * attackable + steady.damage) / cycleTime + delta : normal.dps;
        totalCycleDps = cycleTime > 0 ? (recovered.totalDps * attackable + steady.totalDamage) / cycleTime + delta : normal.totalDps;
      } else {
        cycleDps = normal.dps;
        totalCycleDps = normal.totalDps;
      }
    }
  }
  const seconds = ctx.assumptions.seconds;
  const usable = hasOutput && (skill || !ctx.source || ctx.profile.mode === "healing");
  const windows = usable ? makeStaticWindows(ctx, normal, skill, followups, startup, recharge, recovered, steadyRecharge) : [];
  const independent = safeExternalSources(ctx.env.external);
  for (const source of independent) {
    const packet = { type: source.type, fixed: source.fixed, label: source.name, noSource: true, noCrit: true, derived: true };
    const amount = sumHp(packetResults(normalFrame, packet));
    windows.push({ start: source.start, end: seconds, primary: amount / source.every, total: amount / source.every });
  }
  const curve = withCurve && usable ? Array.from({ length: 101 }, (_, index) => {
    const t = seconds * index / 100;
    const v = integrateStatic(windows, t);
    return { t, damage: v.primary, total: v.total, sp: null };
  }) : [];
  return { normal: hasOutput ? normal : { ...normal, hit: null, dps: null, totalHit: null, totalDps: null },
    skill, steadySkill, cycleDps, totalCycleDps, startup, recharge, seconds, curve,
    cumulative: usable ? integrateStatic(windows, seconds).primary : null,
    multi: usable ? integrateStatic(windows, seconds).total : null,
    composition: normal.composition.some(row => row.amount > 0) ? normal.composition : skill?.composition ?? [], usable };
}
