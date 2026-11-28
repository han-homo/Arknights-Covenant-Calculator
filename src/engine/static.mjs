import { EVENT, EPSILON, attacksInWindow, frameTime, modifier } from "./rules.mjs";
import { addBattleLayers, procPackets, safeExternalSources, startSupportedBondBuffs } from "./combat-effects.mjs";
import { combatFrame, combatRuntime, packetResults, packetsForAttack, attackPacketsForTarget } from "./operators.mjs";
import { priorityDuration, priorityImpacts, wisdelCenters, wisdelShadow } from "./priority.mjs";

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
    return frameTime(elapsed + deathDelay);
  }
  return model.duration > 0 ? frameTime(model.duration) : model.duration;
}

export function skillRecovery(source, frame, first = false) {
  if (!source || frame.adjustedCost === 0) return { time: 0, type: "none" };
  const cost = frame.adjustedCost;
  let states = [[1, 0]];
  if (!first) {
    for (const item of frame.fx.skillEndSp) states = states.flatMap(([prob, sp]) => [
      [prob * item.prob, sp + item.amount], [prob * (1 - item.prob), sp],
    ]);
  } else if (frame.fx.deploySpRange) {
    const [lower, upper] = frame.fx.deploySpRange;
    states = Array.from({ length: upper - lower }, (_, i) => [1 / (upper - lower), lower + i]);
  }
  const upfront = first ? source.initialSp + frame.fx.initialSp : 0;
  const needed = states.reduce((sum, [prob, sp]) => sum + prob * Math.max(0, cost - upfront - sp), 0);
  const increment = source.spIncrement > 0 ? source.spIncrement : 1;
  const attackRate = frame.specs.enabled ? frame.timing.perSecond : 0;
  const recurring = frame.fx.periodicSp;
  const talentProc = frame.fx.logosProc;
  const additional = (frame.fx.spPerAttack ?? 0) + (talentProc?.count ?? 0) * (talentProc?.prob ?? 0) * (talentProc?.grantsSp ?? 0);
  switch (source.recovery) {
    case "INCREASE_WITH_TIME": {
      const rate = frame.attrs.sp * increment + additional * attackRate;
      return { time: needed === 0 ? 0 : rate > 0 ? needed / rate : Infinity, type: "time" };
    }
    case "INCREASE_WHEN_ATTACK": {
      const rate = attackRate * increment + (recurring ? recurring.amount / recurring.every : 0);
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
  const centers = frame.ctx.profile.code === "wisdel" ? wisdelCenters(frame, description.count) : [];
  for (let target = 0; target < description.count; target++) {
    const packets = attackPacketsForTarget(frame, description, options, target, centers);
    if (description.extraHit > 0) packets.push({ ...description.packet, weight: description.extraHit });
    const perTarget = [];
    const debuffRate = target === 0 ? frame.model.resDebuffRate : 0;
    const atTarget = debuffRate ? { ...frame, damageEffects: { ...frame.damageEffects,
      resMods: [...frame.damageEffects.resMods, modifier("res", "scale", debuffRate, frame.source.name, frame.op.source)] } } : frame;
    const append = packet => packetResults(atTarget, packet);
    const beforeHit = options.nonAttack ? [] : procPackets(frame, EVENT.HIT, null, undefined, proc => proc.beforeHit);
    for (const packet of packets) {
      if (!packet.derived) for (const extra of beforeHit) {
        perTarget.push(...append({ ...extra, weight: extra.weight * (packet.weight ?? 1) }));
      }
      for (const result of append(packet)) {
        perTarget.push(result);
        if (!(result.amount > 0)) continue;
        const events = options.nonAttack ? [EVENT.DAMAGE] : [EVENT.HIT, EVENT.DAMAGE];
        for (const event of events) for (const extra of procPackets(frame, event, result, undefined, proc => !proc.beforeHit)) {
          const sub = append(extra);
          if (extra.uniform) uniformRows.push(...sub);
          else if (extra.spread) for (let j = 1; j < frame.enemy.targets; j++) allRows.push(...sub);
          else if (extra.adjacent) allRows.push(...sub);
          else perTarget.push(...sub);
        }
      }
    }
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

function attackSummary(frame, enabled = frame.specs.enabled) {
  const hits = enabled ? staticHits(frame) : { hit: 0, totalHit: 0, rows: [], allRows: [], targetHits: [] };
  const dots = staticDots(frame, hits, frame.interval);
  const dot = dots.filter(row => row.index === 0).reduce((sum, row) => sum + row.amount, 0);
  const rate = frame.timing.perSecond;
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
  const rows = steps.flatMap(step => step.rows);
  const allRows = steps.flatMap(step => step.allRows);
  const lingering = model.script === "slashes" ? attackSummary(combatFrame(ctx,
    { ...frame.ctx.rt, slashing: false }, frame.ctx.time + model.slashCount * model.slashEvery, true)) : null;
  const lingerSeconds = lingering ? model.duration : 0;
  const lingerAttacks = lingering?.frame.specs.enabled ?
    attacksInWindow(lingerSeconds, ctx.assumptions.firstAttack, lingering.frame.timing.frames) : 0;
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

function burstSummary(ctx, frame, duration) {
  const kind = frame.model.kind;
  const model = frame.model;
  if (kind === "unavailable" || kind === "none" || ctx.profile.mode === "complex" || ctx.profile.mode === "healing") return null;
  if (model.script) return scriptedSummary(ctx, frame, duration);
  if (kind === "reactive") return reactiveSummary(frame);
  const opening = model.opening ? staticHits(frame, model.opening) : { hit: 0, totalHit: 0, rows: [], allRows: [] };
  if (kind === "instant" || kind === "strike" || kind === "sequence") {
    const all = kind === "sequence" ? model.sequence.map(step => staticHits(frame, step)) :
      model.noDamage ? [] : [staticHits(frame, { nonAttack: kind === "instant" })];
    if (model.opening) all.push(opening);
    const hit = all.reduce((sum, step) => sum + step.hit, 0);
    const total = all.reduce((sum, step) => sum + step.totalHit, 0);
    const active = kind === "strike" ? frame.interval : kind === "sequence" ? duration : 0;
    const dpsWindow = model.impactWindow ?? active;
    return { atk: frame.attrs.atk, aspd: frame.attrs.aspd, interval: frame.interval, hit, totalHit: total,
      dps: dpsWindow > 0 ? hit / dpsWindow : null, totalDps: dpsWindow > 0 ? total / dpsWindow : null, dpsWindow,
      damage: hit, totalDamage: total, duration: active, rows: all.flatMap(step => step.rows),
      composition: all.flatMap(step => step.allRows).map(row => ({ ...row, amount: row.amount / (dpsWindow || 1) })), frame };
  }
  const result = attackSummary(frame);
  const active = model.kind === "permanent" || duration < 0 ? Infinity : duration;
  const hasWindow = Number.isFinite(active) && frame.specs.enabled;
  const firstAttack = ctx.assumptions.firstAttack;
  const attacks = hasWindow ? attacksInWindow(active, firstAttack, frame.timing.frames) : null;
  const difference = hasWindow ? attacks - active * frame.timing.perSecond : 0;
  let extraDamage = difference * result.hit;
  let totalExtraDamage = difference * result.totalHit;
  if (model.overloadScale && duration > 0) {
    const half = frameTime(duration / 2);
    const overload = attackSummary(combatFrame(ctx, frame.ctx.rt, (frame.ctx.rt.castAt ?? frame.ctx.time) + half, true));
    if (hasWindow) {
      const before = attacksInWindow(half, firstAttack, frame.timing.frames);
      const after = attacks - before;
      const firstDifference = before - half * frame.timing.perSecond;
      const secondDifference = after - (active - half) * overload.frame.timing.perSecond;
      extraDamage = firstDifference * result.hit + secondDifference * overload.hit;
      totalExtraDamage = firstDifference * result.totalHit + secondDifference * overload.totalHit;
    }
    result.dps = (result.dps + overload.dps) / 2;
    result.totalDps = (result.totalDps + overload.totalDps) / 2;
    result.rows.push(...overload.rows);
    result.composition = [...result.composition, ...overload.composition].map(row => ({ ...row, amount: row.amount / 2 }));
  }
  if (model.tick) {
    const pulse = staticHits(frame, model.tick);
    const overlap = ctx.assumptions.summonOverlap ? 1 + Math.min(15, duration) / duration : 1;
    result.hit = pulse.hit;
    result.totalHit = pulse.totalHit;
    result.dps += pulse.hit / model.tick.every * overlap;
    result.totalDps += pulse.totalHit / model.tick.every * overlap;
    result.rows.push(...pulse.rows);
    result.composition.push(...pulse.allRows.map(row => ({ ...row, amount: row.amount / model.tick.every * overlap })));
  }
  if (model.opening && duration > 0) {
    result.dps += opening.hit / duration;
    result.totalDps += opening.totalHit / duration;
    result.rows.push(...opening.rows);
    result.composition.push(...opening.allRows.map(row => ({ ...row, amount: row.amount / duration })));
  }
  if (model.reflect && ctx.assumptions.incomingEvery > 0 && ctx.assumptions.incomingPhysical) {
    const counter = { type: "physical", atk: frame.attrs.def, scale: model.reflect, label: "泡泡 · 反伤", noCrit: true };
    const reflected = sumHp(packetResults(frame, counter)) / ctx.assumptions.incomingEvery;
    result.dps += reflected;
    result.totalDps += reflected;
    result.composition.push({ type: "physical", amount: reflected, label: counter.label });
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

function makeStaticWindows(ctx, normal, skill, second, warmup, recharge, recovered = normal) {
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
  add(0, warmup, normal);
  let time = warmup;
  let iteration = 0;
  while (time <= seconds + EPSILON && iteration < 30000) {
    const current = iteration > 0 && second ? second : skill;
    if (type === "instant") {
      windows.push({ at: time, start: time, end: time, primary: 0, total: 0,
        amount: current.damage, totalAmount: current.totalDamage });
    } else {
      add(time, time + current.duration, current);
      time += current.duration;
    }
    if (type === "drain" || !Number.isFinite(time)) break;
    if (type === "passive") {
      add(time, seconds, normal);
      break;
    }
    const pause = Math.max(0, current.frame.model.postStun ?? 0);
    const wait = Math.max(type === "instant" ? 0.05 : 0, recharge,
      current.frame.source?.recovery === "INCREASE_WHEN_ATTACK" ? pause + recharge : pause);
    add(time + pause, time + wait, recovered);
    time += wait;
    iteration++;
  }
  return windows;
}

export function staticComparison(ctx, withCurve = true) {
  const time = ctx.assumptions.deployAt + ctx.assumptions.snapshot;
  const normalRuntime = combatRuntime({ theory: true, offAt: ctx.assumptions.deployAt });
  addBattleLayers(ctx, normalRuntime, EVENT.DEPLOY);
  startSupportedBondBuffs(ctx, normalRuntime, ctx.assumptions.deployAt, true);
  if (ctx.assumptions.snapshot > 0) {
    const start = combatFrame(ctx, normalRuntime, ctx.assumptions.deployAt);
    if (start.specs.enabled) normalRuntime.attacks = Math.floor(ctx.assumptions.snapshot * start.timing.perSecond + EPSILON);
  }
  const normalFrame = combatFrame(ctx, normalRuntime, time, false);
  const normal = attackSummary(normalFrame);
  const modeled = !["none", "unavailable"].includes(ctx.skill.kind) &&
    !["healing", "complex"].includes(ctx.profile.mode);
  const first = modeled ? skillRecovery(ctx.source, normalFrame, true).time : null;
  const startup = ctx.skill.kind === "passive" ? 0 :
    first === null ? null : first + ctx.assumptions.castDelay + (ctx.skill.startAnimation ?? 0);
  const refill = modeled ? skillRecovery(ctx.source, normalFrame).time : null;
  const recharge = refill === null ? null : refill + ctx.assumptions.castDelay;
  function skillWindow(casts, wait) {
    const liberator = ctx.profile.code === "mlynar";
    const idle = Number.isFinite(wait) ? wait : ctx.assumptions.snapshot;
    const castAt = liberator ? ctx.assumptions.deployAt + idle : time;
    const rt = combatRuntime({ ...normalRuntime, casts, castAt, slashing: ctx.skill.script === "slashes",
      idleLock: idle, bondDelta: { ...normalRuntime.bondDelta }, traitCounters: { ...normalRuntime.traitCounters } });
    if (ctx.skill.kind !== "passive") {
      addBattleLayers(ctx, rt, EVENT.SKILL_START);
      startSupportedBondBuffs(ctx, rt, castAt);
    }
    const frame = combatFrame(ctx, rt, castAt, true);
    return burstSummary(ctx, frame, estimateDuration(ctx, frame.model, frame));
  }
  const skill = modeled ? skillWindow(1, startup) : null;
  let second = skill && (ctx.skill.second || ctx.skill.repeat || ctx.profile.code === "mlynar") ? skillWindow(2, recharge) : null;
  let recovered = normal;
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
      second = summonRates(skillWindow(2, recharge), limit);
      recovered = summonRates({ ...normal }, limit);
    }
    summonRates(skill, firstCount);
    summonRates(normal, deployed);
  }
  let cycleDps = !ctx.source ? normal.dps : null;
  let totalCycleDps = !ctx.source ? normal.totalDps : null;
  const hasOutput = ctx.profile.enabled || ctx.profile.mode === "dormant" || ctx.profile.mode === "healing";
  if (skill) {
    if (!Number.isFinite(startup) || ctx.skill.kind === "passive") {
      cycleDps = normal.dps;
      totalCycleDps = normal.totalDps;
    } else if (ctx.skill.kind !== "drain") {
      const steady = second ?? skill;
      if (!Number.isFinite(steady.duration)) {
        cycleDps = steady.dps;
        totalCycleDps = steady.totalDps;
      } else if (Number.isFinite(recharge)) {
        const pause = steady.frame.model.postStun ?? 0;
        const recovery = ctx.source.recovery === "INCREASE_WHEN_ATTACK" ? recharge + pause : Math.max(recharge, pause);
        const cycleTime = recovery + steady.duration;
        const attackable = Math.max(0, recovery - pause);
        cycleDps = cycleTime > 0 ? (recovered.dps * attackable + steady.damage) / cycleTime : normal.dps;
        totalCycleDps = cycleTime > 0 ? (recovered.totalDps * attackable + steady.totalDamage) / cycleTime : normal.totalDps;
      } else {
        cycleDps = normal.dps;
        totalCycleDps = normal.totalDps;
      }
    }
  }
  const seconds = ctx.assumptions.seconds;
  const usable = hasOutput && (skill || !ctx.source || ctx.profile.mode === "healing");
  const windows = usable ? makeStaticWindows(ctx, normal, skill, second, startup, recharge, recovered) : [];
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
    skill, steadySkill: second, cycleDps, totalCycleDps, startup, recharge, seconds, curve,
    cumulative: usable ? integrateStatic(windows, seconds).primary : null,
    multi: usable ? integrateStatic(windows, seconds).total : null,
    composition: normal.composition.some(row => row.amount > 0) ? normal.composition : skill?.composition ?? [], usable };
}
