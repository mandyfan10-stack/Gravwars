import { Vector3 } from 'three';
import { CRYSTAL, Crystal, Faction, Projectile, Target } from '../combatTypes';
import { PLAYER_HALF_SEGMENT, PLAYER_RADIUS } from '../constants';
import type { PhysicsWorld, Rapier } from '../physics';

/** Thickest wall a bullet is tested against, m. */
const PIERCE_PROBE = 1.2;

export interface RayWorldHit {
  t: number;
  normal: Vector3;
  handle: number;
}

export type RayFilter = (c: { handle: number }) => boolean;

const _a = new Vector3();
const _b = new Vector3();
const _seg = new Vector3();
const _raySeg = new Vector3();
const _c0 = new Vector3();
const _c1 = new Vector3();
const _p = new Vector3();
const _q = new Vector3();
const _rel = new Vector3();

/** Closest points between segments p0p1 and q0q1. Returns squared distance, s/t written to out. */
export function segSeg(p0: Vector3, p1: Vector3, q0: Vector3, q1: Vector3, out: { s: number; t: number }): number {
  const d1 = _p.copy(p1).sub(p0);
  const d2 = _q.copy(q1).sub(q0);
  const r = new Vector3().copy(p0).sub(q0);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= 1e-9 && e <= 1e-9) {
    s = t = 0;
  } else if (a <= 1e-9) {
    t = Math.min(1, Math.max(0, f / e));
  } else {
    const c = d1.dot(r);
    if (e <= 1e-9) {
      s = Math.min(1, Math.max(0, -c / a));
    } else {
      const b = d1.dot(d2);
      const den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.min(1, Math.max(0, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.min(1, Math.max(0, (b - c) / a));
      }
    }
  }
  out.s = s;
  out.t = t;
  const cp = p0.clone().addScaledVector(d1, s);
  const cq = q0.clone().addScaledVector(d2, t);
  return cp.distanceToSquared(cq);
}

/** Raycast against world colliders (skipping character capsules via `notCharacter`). */
export function rayWorld(
  R: Rapier, world: PhysicsWorld, notCharacter: RayFilter, from: Vector3, to: Vector3,
): RayWorldHit | null {
  const d = _raySeg.copy(to).sub(from);
  const len = d.length();
  if (len < 1e-6) return null;
  d.divideScalar(len);
  const ray = new R.Ray(from, d);
  const hit = world.castRayAndGetNormal(ray, len, true, undefined, undefined, undefined, undefined, notCharacter);
  if (!hit) return null;
  return { t: hit.timeOfImpact / len, normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z), handle: hit.collider.handle };
}

/** Clear line between two points (character capsules do not block). */
export function lineOfSight(
  R: Rapier, world: PhysicsWorld, notCharacter: RayFilter, from: Vector3, to: Vector3, margin = 0.3,
): boolean {
  const d = _raySeg.copy(to).sub(from);
  const len = d.length();
  if (len < 1e-6) return true;
  const hit = world.castRay(new R.Ray(from, d.divideScalar(len)), Math.max(0, len - margin), true,
    undefined, undefined, undefined, undefined, notCharacter);
  return !hit;
}

/** How far a ray entering collider `handle` at `entry` along `dir` travels inside it (null: thicker than the probe). */
export function wallThickness(R: Rapier, world: PhysicsWorld, handle: number, entry: Vector3, dir: Vector3): number | null {
  const from = _p.copy(entry).addScaledVector(dir, PIERCE_PROBE);
  const hit = world.castRay(new R.Ray(from, _q.copy(dir).negate()), PIERCE_PROBE, true,
    undefined, undefined, undefined, undefined, (c) => c.handle === handle);
  if (!hit || hit.timeOfImpact < 1e-4) return null;
  return PIERCE_PROBE - hit.timeOfImpact;
}

/** Analytical capsule raycast against living enemy targets. */
export function rayTargets(
  targets: Target[],
  targetById: (id: number) => Target | undefined,
  p: Pick<Projectile, 'owner' | 'team'> & { radius?: number; skipCars?: boolean; hitTargets?: Set<number> },
  from: Vector3,
  to: Vector3,
) {
  let best: { t: number; target: Target; head: boolean } | null = null;
  const st = { s: 0, t: 0 };
  const pr = p.radius ?? 0.04;
  for (const tg of targets) {
    if (!tg.alive || tg.id === p.owner || tg.team === p.team || p.hitTargets?.has(tg.id) || (tg.npc === 'car' && (p.skipCars || (p.owner !== 0 && !targetById(p.owner)?.isHuman)))) continue;
    _c0.copy(tg.center).addScaledVector(tg.up, -PLAYER_HALF_SEGMENT);
    _c1.copy(tg.center).addScaledVector(tg.up, PLAYER_HALF_SEGMENT);
    const d2 = segSeg(from, to, _c0, _c1, st);
    const r = (tg.radius ?? PLAYER_RADIUS) + pr;
    if (d2 > r * r) continue;
    // back off to the capsule surface (approximately)
    const len = from.distanceTo(to);
    const back = Math.sqrt(Math.max(r * r - d2, 0)) / Math.max(len, 1e-6);
    const t = Math.max(0, st.s - back);
    if (best && best.t <= t) continue;
    const hitPos = from.clone().lerp(to, t);
    const head = hitPos.sub(tg.center).dot(tg.up) > PLAYER_HALF_SEGMENT - 0.05;
    best = { t, target: tg, head };
  }
  return best;
}

/**
 * Targets within `reach` of `from` (to the capsule surface) inside the cone around `dir` (cos of the half-angle),
 * not behind a wall, nearest first. One right on the line counts whatever the cone.
 */
export function targetsInReach(
  R: Rapier,
  world: PhysicsWorld,
  notCharacter: RayFilter,
  targets: Target[],
  targetById: (id: number) => Target | undefined,
  owner: number,
  from: Vector3,
  dir: Vector3,
  reach: number,
  cos: number,
): { target: Target; pos: Vector3; dist: number }[] {
  const team = targetById(owner)?.team ?? null;
  const out: { target: Target; pos: Vector3; dist: number }[] = [];
  const tip = _a.copy(from).addScaledVector(dir, reach);
  const line = rayTargets(targets, targetById, { owner, team }, from, tip);
  for (const tg of targets) {
    if (!tg.alive || tg.id === owner || tg.team === team) continue;
    // nearest point of the capsule's axis to the attacker
    _c0.copy(tg.center).addScaledVector(tg.up, -PLAYER_HALF_SEGMENT);
    const k = Math.max(-1, Math.min(1, _seg.copy(from).sub(tg.center).dot(tg.up) / PLAYER_HALF_SEGMENT));
    const q = tg.center.clone().addScaledVector(tg.up, k * PLAYER_HALF_SEGMENT);
    const v = _rel.copy(q).sub(from);
    const len = v.length();
    const r = tg.radius ?? PLAYER_RADIUS;
    const dist = Math.max(0, len - r);
    if (dist > reach) continue;
    const onLine = line?.target === tg;
    if (!onLine && len > 1e-4 && v.dot(dir) / len < cos) continue;
    // a wall in between stops the blow
    const wall = len > 1e-4 ? rayWorld(R, world, notCharacter, from, q) : null;
    if (wall && wall.t * len < len - r - 0.05) continue;
    const pos = len > 1e-4 ? from.clone().addScaledVector(v, Math.max(0, len - r) / len) : q;
    out.push({ target: tg, pos, dist });
  }
  return out.sort((x, y) => x.dist - y.dist);
}

/** Nearest point of a crystal's axis to `p`. */
export function crystalAxis(c: Crystal, p: Vector3, out = new Vector3()): Vector3 {
  const k = Math.max(-CRYSTAL.half, Math.min(CRYSTAL.half, _q.copy(p).sub(c.pos).dot(c.up)));
  return out.copy(c.pos).addScaledVector(c.up, k);
}

/** How far `p` is from a crystal (its axis): the 5 m rule. */
export function crystalDistance(c: Crystal, p: Vector3): number {
  return crystalAxis(c, p, _p).distanceTo(p);
}

/** Enemy crystal a segment from → to passes through (as a fraction of it), for projectiles of `team`. */
export function rayCrystals(
  crystals: Crystal[], team: Faction | null, from: Vector3, to: Vector3, skip?: Set<string>,
): { t: number; c: Crystal } | null {
  let best: { t: number; c: Crystal } | null = null;
  const st = { s: 0, t: 0 };
  for (const c of crystals) {
    if (!c.alive || c.team === team || !team || team.includes(':') || skip?.has(c.team)) continue;
    _c0.copy(c.pos).addScaledVector(c.up, -CRYSTAL.half);
    _c1.copy(c.pos).addScaledVector(c.up, CRYSTAL.half);
    const d2 = segSeg(from, to, _c0, _c1, st);
    if (d2 > CRYSTAL.radius ** 2) continue;
    const len = from.distanceTo(to);
    const t = Math.max(0, st.s - Math.sqrt(CRYSTAL.radius ** 2 - d2) / Math.max(len, 1e-6));
    if (!best || t < best.t) best = { t, c };
  }
  return best;
}

/** An enemy crystal within a blow's reach in front of `eye`. */
export function crystalInReach(
  crystals: Crystal[], targetById: (id: number) => Target | undefined, owner: number, eye: Vector3, dir: Vector3, reach: number,
): { c: Crystal; pos: Vector3 } | null {
  const hit = rayCrystals(crystals, targetById(owner)?.team ?? null, eye, _b.copy(eye).addScaledVector(dir, reach + CRYSTAL.radius));
  return hit ? { c: hit.c, pos: eye.clone().lerp(_b, hit.t) } : null;
}
