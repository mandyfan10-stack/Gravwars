import { Vector3 } from 'three';
import { CombatEvent, Crystal, DAMAGE_SCALE, DamageOpts, Faction, NOISE, Noise, Target } from '../combatTypes';
import type { Props } from '../props';
import { KICK, MELEE, WeaponId, WEAPONS } from '../weapons';
import type { RayWorldHit } from './queries';

export interface MeleeContext {
  readonly visualOnly: boolean;
  readonly noises: Noise[];
  readonly events: CombatEvent[];
  readonly props: Props | null;
  target: (id: number) => Target | undefined;
  unguard: (owner: number) => void;
  inReach: (owner: number, from: Vector3, dir: Vector3, reach: number, cos: number) => { target: Target; pos: Vector3; dist: number }[];
  rayTargets: (p: { owner: number; team: Faction | null }, from: Vector3, to: Vector3) => { t: number; target: Target; head: boolean } | null;
  rayWorld: (from: Vector3, to: Vector3) => RayWorldHit | null;
  crystalInReach: (owner: number, eye: Vector3, dir: Vector3, reach: number) => { c: Crystal; pos: Vector3 } | null;
  damage: (tg: Target, amount: number, owner: number, head: boolean, pos: Vector3, opts?: DamageOpts) => void;
  hurtCrystal: (c: Crystal, damage: number, owner: number, from: Vector3, pos: Vector3) => void;
  onWorldDamage: (handle: number, damage: number) => void;
}

const _push = new Vector3();

/** Shove a target away from the attacker along its own ground (`speed` m/s) and a little up. */
export function shoveTarget(tg: Target, from: Vector3, speed: number, lift: number) {
  if (!tg.onImpulse) return;
  const d = _push.copy(tg.center).sub(from);
  d.addScaledVector(tg.up, -d.dot(tg.up));
  if (d.lengthSq() < 1e-6) return;
  tg.onImpulse(d.normalize().multiplyScalar(speed).addScaledVector(tg.up, speed * lift));
}

/**
 * Punch: lands on everyone within reach in front (splash), each one shoved back. Nobody there: the first wall /
 * crate along the view takes it.
 */
export function executeMelee(ctx: MeleeContext, weapon: WeaponId, owner: number, eye: Vector3, dir: Vector3) {
  ctx.unguard(owner);
  const def = WEAPONS[weapon];
  const d = dir.clone().normalize();
  ctx.noises.push({ pos: eye.clone(), radius: NOISE.punch, owner });
  const hits = ctx.inReach(owner, eye, d, def.reach, MELEE.cos);
  const to = eye.clone().addScaledVector(d, def.reach);
  const line = ctx.rayTargets({ owner, team: ctx.target(owner)?.team ?? null }, eye, to);
  const crystal = ctx.crystalInReach(owner, eye, d, def.reach);
  if (ctx.visualOnly) {
    const wh = !hits.length && !crystal ? ctx.rayWorld(eye, to) : null;
    ctx.events.push({ type: 'melee', kind: 'punch', owner, pos: wh ? eye.clone().lerp(to, wh.t) : null, target: null, hits: 0 });
    return;
  }
  for (const h of hits) {
    const head = line?.target === h.target && line.head;
    shoveTarget(h.target, eye, MELEE.push, MELEE.lift);
    ctx.damage(h.target, Math.round(def.damage * (head ? def.headMul : 1)), owner, head, h.pos, { noPush: true, weapon });
  }
  if (crystal) ctx.hurtCrystal(crystal.c, def.damage * DAMAGE_SCALE, owner, eye, crystal.pos);
  if (hits.length || crystal) {
    ctx.events.push({ type: 'melee', kind: 'punch', owner, pos: (hits[0]?.pos ?? crystal!.pos).clone(), target: hits[0]?.target.id ?? null, hits: hits.length });
    return;
  }
  const wh = ctx.rayWorld(eye, to);
  if (wh) {
    const pos = eye.clone().lerp(to, wh.t);
    const prop = ctx.props?.of(wh.handle) ?? -1;
    if (prop >= 0) {
      if (!ctx.props!.damage(prop, 16)) ctx.props!.push(prop, d.clone().multiplyScalar(2.5), pos);
    } else ctx.onWorldDamage(wh.handle, Math.round(def.blockDamage * 0.5));
    ctx.events.push({ type: 'melee', kind: 'punch', owner, pos, target: null, hits: prop >= 0 ? 1 : 0 });
    return;
  }
  ctx.events.push({ type: 'melee', kind: 'punch', owner, pos: null, target: null, hits: 0 });
}

/**
 * Kick (V): from the hip, along the ground the attacker stands on, a wide cone. Everyone in it takes KICK.damage HP
 * and flies back; crates and barrels fly off. Returns how many living targets it got (the caller sets the cooldown).
 */
export function executeKick(ctx: MeleeContext, owner: number, eye: Vector3, dir: Vector3, up: Vector3): number {
  ctx.unguard(owner);
  const hip = eye.clone().addScaledVector(up, -0.85);
  // aim along the ground, but a look down / up still tilts it a little (a crate on a step)
  const d = dir.clone().addScaledVector(up, -dir.dot(up) * 0.7);
  if (d.lengthSq() < 1e-4) d.copy(dir);
  d.normalize();
  ctx.noises.push({ pos: eye.clone(), radius: NOISE.punch, owner });
  let first: Vector3 | null = null;
  let target: number | null = null;
  let wallHit = false;
  const hits = [...ctx.inReach(owner, hip, d, KICK.reach, KICK.cos), ...ctx.inReach(owner, eye, d, KICK.reach * 0.8, KICK.cos)]
    .filter((h, i, all) => all.findIndex((o) => o.target === h.target) === i);
  if (ctx.visualOnly) {
    const propHits = ctx.props ? ctx.props.inCone(hip, d, KICK.reach, KICK.cos) : [];
    const wh = !hits.length && !propHits.length
      ? (ctx.rayWorld(hip, hip.clone().addScaledVector(d, KICK.reach)) ?? ctx.rayWorld(eye, eye.clone().addScaledVector(dir, KICK.reach)))
      : null;
    const pos = hits[0]?.pos ?? (propHits.length && ctx.props ? ctx.props.pos(propHits[0]) : null)
      ?? (wh ? hip.clone().addScaledVector(d, KICK.reach * wh.t) : null);
    ctx.events.push({ type: 'melee', kind: 'kick', owner, pos: pos?.clone() ?? null, target: null, hits: hits.length + propHits.length + (wh ? 1 : 0) });
    return hits.length + propHits.length + (wh ? 1 : 0);
  }
  for (const h of hits) {
    first ??= h.pos;
    if (h.target.npc !== 'car') target ??= h.target.id;
    shoveTarget(h.target, hip, KICK.push, KICK.lift);
    ctx.damage(h.target, KICK.damage, owner, false, h.pos, { raw: true, noPush: true, weapon: 'kick' });
  }
  let n = hits.length;
  if (ctx.props) {
    for (const i of ctx.props.inCone(hip, d, KICK.reach, KICK.cos)) {
      const at = ctx.props.pos(i);
      // into the crate a bit above its middle: it tumbles away (and breaks after a few kicks)
      if (!ctx.props.damage(i, 10)) {
        const push = d.clone().multiplyScalar(KICK.propSpeed).addScaledVector(up, KICK.propSpeed * 0.3);
        ctx.props.push(i, push, at.clone().addScaledVector(up, 0.15).addScaledVector(d, -0.2));
      }
      first ??= at;
      n++;
    }
  }
  if (!n) {
    const wh = ctx.rayWorld(hip, hip.clone().addScaledVector(d, KICK.reach))
      ?? ctx.rayWorld(eye, eye.clone().addScaledVector(dir, KICK.reach));
    if (wh) {
      first = hip.clone().addScaledVector(d, KICK.reach * wh.t);
      ctx.onWorldDamage(wh.handle, Math.round(WEAPONS.fists.blockDamage));
      wallHit = true;
      n++;
    }
  }
  if (first) {
    const kicker = ctx.target(owner);
    if (kicker?.onImpulse) {
      const back = _push.copy(dir).negate();
      back.addScaledVector(up, -back.dot(up) * 0.5).normalize();
      const pushSpeed = wallHit ? KICK.wallRecoilPush : KICK.recoilPush;
      const liftSpeed = wallHit ? 3.4 : 2.2;
      kicker.onImpulse(back.multiplyScalar(pushSpeed).addScaledVector(up, liftSpeed));
    }
  }
  ctx.events.push({ type: 'melee', kind: 'kick', owner, pos: first?.clone() ?? null, target, hits: n });
  return n;
}
