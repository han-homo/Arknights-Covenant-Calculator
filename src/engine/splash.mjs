import { EPSILON } from "./rules.mjs";

const THROWER_RADIUS = 0.9;
const SHADOW_RADIUS = 1.1;
const MORPHIS_RADIUS = 1.5;

function parsePoints(value) {
  if (!value.trim()) return null;
  const pair = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*[,，]\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*$/;
  const points = value.split(/[/;；\n]/).map(part => part.match(pair)?.slice(1).map(Number));
  return points.every(pt => pt?.every(n => Number.isFinite(n) && Math.abs(n) <= 100)) ? points : null;
}

export function splashGeometry(a, count, code) {
  const parsed = parsePoints(a.splashPositions);
  const positions = parsed?.length === count ? parsed : null;
  const cluster = a.splashLayout === "cluster" ||
    a.splashLayout === "default" && (["wisdel", "leizi2"].includes(code) || a.morphCluster);
  return { positions, cluster, invalid: !!a.splashPositions.trim() && !positions, collision: a.splashCollision };
}

function closeTo(geometry, center, target, radius, collision = 0) {
  if (center === target) return true;
  if (!geometry.positions) return geometry.cluster;
  const a = geometry.positions[center];
  const b = geometry.positions[target];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= radius + collision + EPSILON;
}

export function morphisNearby(geometry, center, target, radius = MORPHIS_RADIUS) {
  return closeTo(geometry, center, target, radius);
}

export function wisdelBlastTargets(frame, center, targets) {
  return targets.filter(index => closeTo(frame.ctx.splashGeometry, center, index, SHADOW_RADIUS));
}

function wisdelRadius(frame) {
  return frame.model.script === "ammo" ? 2.5 : THROWER_RADIUS;
}

export function splashKind(frame, options = {}) {
  if (options.nonAttack) return null;
  if (frame.ctx.profile.code === "wisdel") return frame.model.extraShocks ? null : "wisdel";
  return frame.model.splash ? "morphis" : frame.model.leiziCurrent ? "leizi" : null;
}

export function buildSplashVolley(frame, info, targets, { random, options } = {}) {
  const kind = splashKind(frame, options);
  if (!kind || !info.directCount || !targets.length) return null;
  const eligible = targets.slice(0, frame.assumption.splashEligible || targets.length);
  if (!eligible.length) return null;
  const { model, ctx } = frame;
  const overloaded = kind === "wisdel" && model.overload;
  const directCount = kind === "wisdel" ? model.grenades ?? 1 : info.directCount;
  const fixedCenters = eligible.slice(0, directCount);
  const shots = overloaded ? 4 : fixedCenters.length;
  const receivers = new Map(targets.map(index => [index, []]));
  const centers = [];
  const talent = ctx.talents[0]?.params ?? {};
  const shocks = kind === "wisdel" ? 1 + (ctx.moduleBase["attack@enable_third_attack"] ?? 0) + (model.extraShocks ?? 0) : 0;
  const shockScale = model.shockScale ?? ctx.moduleBase["attack@append_atk_scale"] ?? 0.5;
  const chance = model.shadowProb ?? talent["attack@prob"] ?? 0;
  const base = info.packet;
  const mainFactor = talent["attack@main_atk_scale"] ?? 1;
  const radius = kind === "wisdel" ? wisdelRadius(frame) : model.leiziCurrent?.radius ?? MORPHIS_RADIUS;
  const collision = kind === "wisdel" ? ctx.splashGeometry.collision : 0;
  const baseScale = overloaded ? model.overloadScale * frame.fx.atkMultiplier : base.scale;
  const blast = chance > 0 && kind === "wisdel" ? {
    ...base, type: "physical", scale: talent["attack@bomb_atk_scale"],
    label: "好礼 · 残影爆炸", derived: true, nonAttack: true, noCrit: true,
    stun: talent["attack@stun"],
  } : null;
  const hitsets = new Map(eligible.map(center => [center,
    targets.filter(index => closeTo(ctx.splashGeometry, center, index, radius, collision))]));
  const expectedBlasts = blast && !random ? new Map() : null;
  for (let shot = 0; shot < shots; shot++) {
    const possible = !overloaded ? [fixedCenters[shot]] :
      random ? [eligible[Math.floor(random() * eligible.length)]] : eligible;
    centers.push(...possible);
    const weight = 1 / possible.length;
    const firstStep = overloaded ? shot * (shocks + 1) : shot;
    for (const center of possible) {
      for (const target of hitsets.get(center)) {
        const main = center === target;
        if (kind === "leizi") {
          receivers.get(target).push({ ...base, splashStep: shot, splashMain: main });
          continue;
        }
        if (kind === "morphis") {
          receivers.get(target).push(main ? { ...base, splashStep: shot, splashMain: true } : {
            ...base, scale: model.splash * frame.fx.atkMultiplier,
            label: "美梦无尽时 · 溅射", nonAttack: true, splashStep: shot,
          });
          continue;
        }
        const scale = baseScale * (main ? mainFactor : 1);
        receivers.get(target).push({ ...base, scale, weight, splashStep: firstStep, splashMain: main,
          splashDelay: overloaded ? firstStep : 0, wisdelMark: main && !!blast });
        for (let shock = 1; shock <= shocks; shock++) receivers.get(target).push({
          ...base, scale: scale * shockScale, weight, label: "维什戴尔 · 余震", derived: true, noCrit: true,
          splashStep: overloaded ? firstStep + shock : shock * shots + shot,
          splashDelay: overloaded ? firstStep + shock : shock, wisdelShock: !!blast,
        });
        if (!expectedBlasts) continue;
        const marked = main || frame.assumption.wisdelPriorMarks || fixedCenters.includes(target);
        const markChance = marked ? 1 : overloaded && eligible.includes(target) ? 1 - (1 - weight) ** shot : 0;
        if (markChance) expectedBlasts.set(target, (expectedBlasts.get(target) ?? 0) + weight * chance * shocks * markChance);
      }
    }
  }
  if (expectedBlasts) {
    const explosionWeights = new Map();
    for (const [center, count] of expectedBlasts) for (const target of wisdelBlastTargets(frame, center, targets))
      explosionWeights.set(target, (explosionWeights.get(target) ?? 0) + count);
    for (const [target, weight] of explosionWeights) receivers.get(target).push({ ...blast, weight });
  }
  if (overloaded && !random) {
    for (const [index, packets] of receivers) {
      const weighted = new Map();
      for (const packet of packets) {
        const key = [packet.label, packet.scale, packet.derived].join("/");
        if (weighted.has(key)) weighted.get(key).weight += packet.weight;
        else weighted.set(key, { ...packet });
      }
      receivers.set(index, [...weighted.values()]);
    }
  }
  return { kind, receivers, centers, blast, chance };
}
