import { EPSILON, COMBAT_FPS, frameTime } from "./rules.mjs";

const SARIA_SOURCE = "https://prts.wiki/w/塞雷娅";
const CALCIFICATION = [
  [1.20, 10], [1.20, 12], [1.20, 14], [1.30, 16], [1.30, 18],
  [1.30, 20], [1.40, 22], [1.45, 24], [1.50, 27], [1.55, 30],
];

export function alliedAmplifiers(db, assumptions, charId) {
  const a = assumptions;
  const calcification = charId === "char_202_demkgt" ? null : CALCIFICATION[a.sariaLevel - 1];
  const silver = db.operators.find(op => op.id === "char_1045_svash2");
  const state = silver?.states?.[a.silverState];
  const skill = charId === silver?.id ? null : state?.skills?.find(s => s.id === "skchr_svash2_3" &&
    Number.isFinite(s.params?.damage_scale) && s.params?.["weak[limit]"] > 0 && s.duration > 0);
  return {
    saria: calcification ? { name: "塞雷娅 · 钙质化", url: SARIA_SOURCE, level: a.sariaLevel,
      scale: calcification[0], start: frameTime(a.sariaStart), duration: calcification[1], targets: a.sariaTargets } : null,
    silver: skill ? { name: "凛御银灰 · 胜利的远景", url: silver.source, level: skill.level,
      frail: skill.params.damage_scale - 1, duration: skill.duration, linger: skill.params["weak[limit]"],
      start: frameTime(a.silverStart), first: frameTime(a.silverFirstHit), frames: a.silverHitFrames,
      targets: a.silverTargets } : null,
  };
}

export function amplifierRows(ctx, index = 0) {
  const { saria, silver } = ctx.amplifiers;
  const time = ctx.rt.theory ? frameTime(ctx.assumptions.snapshot) : ctx.time;
  const present = ctx.rt.theory ? 0 : Math.max(frameTime(ctx.assumptions.enterAt), ctx.rt.targetBornAt ?? 0);
  const rows = [];
  const covered = effect => effect && time + EPSILON >= present && (!effect.targets || index < effect.targets);
  if (covered(saria) && time + EPSILON >= saria.start && time < saria.start + saria.duration - EPSILON)
    rows.push({ ...saria, type: "artsScale", value: saria.scale });
  if (covered(silver)) {
    const first = silver.start + silver.first;
    const lastPossible = Math.min(time + EPSILON, silver.start + silver.duration - EPSILON);
    const period = silver.frames / COMBAT_FPS;
    if (lastPossible >= first) {
      const lastHit = first + Math.floor((lastPossible - first) / period) * period;
      if (lastHit + EPSILON >= present && time < lastHit + silver.linger - EPSILON)
        rows.push({ ...silver, type: "frail", value: silver.frail });
    }
  }
  return rows;
}

export function damageWithAmplifiers(effects, amps) {
  return { ...effects, artsTakenScale: amps.find(row => row.type === "artsScale")?.value ?? 1,
    supportFrail: amps.find(row => row.type === "frail")?.value ?? 0 };
}

export function targetAmplifiedFrame(frame, index) {
  if (index === 0 || !(frame.ctx.amplifiers.saria || frame.ctx.amplifiers.silver)) return frame;
  return { ...frame, damageEffects: damageWithAmplifiers(frame.damageEffects, amplifierRows(frame.ctx, index)) };
}
