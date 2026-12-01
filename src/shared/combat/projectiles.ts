import { Vector3 } from 'three';
import {
  BulletMaterial, CombatEvent, Crystal, DAMAGE_SCALE, DamageOpts, Faction, GRENADE_GRIP, MAX_HP, NOISE, Noise,
  Projectile, REGEN, RICOCHET, SPAWN_GUARD, Target,
} from '../combatTypes';
import { DEFAULT_MOVEMENT } from '../constants';
import type { MapData } from '../map';
import type { Props } from '../props';
import {
  crossbowSpec, energyLeft, PENETRATION, REVOLVER_RICOCHET_DAMAGE, REVOLVER_RICOCHET_RANGE, WeaponId, WEAPONS,
} from '../weapons';
import type { Wind } from '../wind';
import type { RayWorldHit } from './queries';

/** A bullet that comes out of a wall slower than this, m/s, stays in it. */
const PIERCE_MIN_SPEED = 120;
const _a = new Vector3();
const _b = new Vector3();
const _acc = new Vector3();
const _wind = new Vector3();
const _rel = new Vector3();
const _dir = new Vector3();
const _push2 = new Vector3();

export interface ProjectileContext {
  readonly map: MapData;
  readonly wind: Wind;
  readonly windMul: number;
  readonly time: number;
  readonly visualOnly: boolean;
  readonly projectiles: Projectile[];
  readonly volley: Projectile[];
  readonly targets: Target[];
  readonly events: CombatEvent[];
  readonly noises: Noise[];
  readonly props: Props | null;
  materialOf: (handle: number) => BulletMaterial | null;
  onWorldDamage: (handle: number, damage: number) => void;
  peekNextId: () => number;
  allocId: () => number;
  target: (id: number) => Target | undefined;
  unguard: (owner: number) => void;
  rayWorld: (from: Vector3, to: Vector3) => RayWorldHit | null;
  rayTargets: (p: Projectile, from: Vector3, to: Vector3) => { t: number; target: Target; head: boolean } | null;
  rayCrystals: (team: Faction | null, from: Vector3, to: Vector3, skip?: Set<string>) => { t: number; c: Crystal } | null;
  lineOfSight: (from: Vector3, to: Vector3, margin?: number) => boolean;
  wallThickness: (handle: number, entry: Vector3, dir: Vector3) => number | null;
  damage: (tg: Target, amount: number, owner: number, head: boolean, pos: Vector3, opts?: DamageOpts) => void;
  hurtCrystal: (c: Crystal, damage: number, owner: number, from: Vector3, pos: Vector3) => void;
  explode: (p: Projectile) => void;
}

/**
 * Fire a gun / throw a grenade. Several pellets (shotgun) go out in a fixed pattern over the cone: one in the
 * middle, the rest on a ring turned a little differently every shot (deterministic per shot). Returns the first.
 */
export function spawnVolley(
  ctx: ProjectileContext, weapon: WeaponId, owner: number, origin: Vector3, dir: Vector3, ownerVel: Vector3,
  down: Vector3, chargeT = 0, teamOverride?: Faction | null,
): Projectile {
  ctx.unguard(owner);
  const def = WEAPONS[weapon];
  const xbow = weapon === 'crossbow' ? crossbowSpec(chargeT) : null;
  const speed = xbow ? xbow.speed : def.speed;
  const d = dir.clone().normalize();
  const u = new Vector3(), v = new Vector3();
  if (def.pellets > 1) {
    u.set(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize();
    v.crossVectors(d, u);
  }
  // Sample turn from the upcoming projectile id before allocId() advances it, preserving deterministic pellet spread.
  const turn = Math.sin(ctx.peekNextId() * 78.233) * 43758.5453;
  ctx.volley.length = 0;
  const team = teamOverride !== undefined ? teamOverride : (ctx.target(owner)?.team ?? null);
  for (let k = 0; k < def.pellets; k++) {
    const pd = d.clone();
    if (k > 0) {
      const a = ((k - 1) / (def.pellets - 1)) * Math.PI * 2 + (turn - Math.floor(turn)) * Math.PI * 2;
      const r = Math.tan(def.cone * (k % 2 ? 1 : 0.6));
      pd.addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r).normalize();
    }
    const p: Projectile = {
      id: ctx.allocId(), weapon, owner, team, pos: origin.clone(), origin: origin.clone(),
      vel: pd.multiplyScalar(speed).addScaledVector(ownerVel, def.inherit),
      down: down.clone().normalize(), age: 0, ricochets: 0, resting: false, alive: true,
      ...(xbow ? {
        radius: xbow.width / 2,
        customDamage: xbow.damage,
        customBlockDamage: xbow.blockDamage,
        customPush: xbow.push,
        chargeLevel: xbow.level,
      } : {}),
    };
    ctx.projectiles.push(p);
    ctx.volley.push(p);
  }
  const p = ctx.volley[0];
  if (weapon !== 'grenade') ctx.noises.push({ pos: origin.clone(), radius: NOISE.gun, owner });
  ctx.events.push({ type: 'fire', weapon, owner, origin: origin.clone(), dir: d, projectile: p.id });
  return p;
}

/**
 * A bullet reaches a world surface: it damages what it hit, then glances off (shallow angle, hard surface),
 * goes through (a wall thin and soft enough for its speed, it slows down) or stays there.
 */
export function handleBulletWorldHit(ctx: ProjectileContext, p: Projectile, end: Vector3, normal: Vector3, handle: number) {
  const def = WEAPONS[p.weapon];
  const speed = p.vel.length();
  const dir = _dir.copy(p.vel).divideScalar(speed);
  const material = ctx.materialOf(handle);
  const cos = -dir.dot(normal);
  // measure the wall before the damage can remove it
  const thick = material && material !== 'metal' && def.power ? ctx.wallThickness(handle, end, dir) : null;
  const prop = ctx.props?.of(handle) ?? -1;
  const baseDmg = p.customDamage ?? def.damage;
  const baseBlockDmg = p.customBlockDamage ?? def.blockDamage;
  if (!ctx.visualOnly) {
    if (prop >= 0) {
      if (!ctx.props!.damage(prop, Math.max(2, Math.round(baseDmg * 1.4)))) {
        ctx.props!.push(prop, _rel.copy(dir).multiplyScalar(def.pellets > 1 ? 0.35 : 0.8), end);
      }
    } else ctx.onWorldDamage(handle, Math.max(1, Math.round(baseBlockDmg * energyLeft(def, speed))));
  }
  ctx.events.push({ type: 'impact', pos: end.clone(), normal: normal.clone(), material: material ?? (prop >= 0 ? 'wood' : undefined) });
  if (p.weapon !== 'crossbow' && material !== 'wood' && cos < RICOCHET.cos && p.ricochets === 0) {
    p.ricochets++;
    p.vel.addScaledVector(normal, -2 * p.vel.dot(normal)).multiplyScalar(RICOCHET.keep);
    // a little scatter off the surface (deterministic per bullet)
    const j = Math.sin(p.id * 12.9898) * 43758.5453;
    p.vel.addScaledVector(normal, speed * RICOCHET.keep * 0.05 * (j - Math.floor(j)));
    p.pos.copy(end).addScaledVector(normal, 0.02);
    ctx.events.push({ type: 'ricochet', pos: end.clone(), normal: normal.clone() });
    return;
  }
  if (p.weapon !== 'crossbow' && material && thick !== null) {
    // reckoned in real bullet speed: `power` at the muzzle, slowed down as the tracer is
    const power = speed * def.power / def.speed;
    const left = power - thick * PENETRATION[material];
    if (left > PIERCE_MIN_SPEED) {
      p.vel.multiplyScalar(left / power);
      p.pos.copy(end).addScaledVector(dir, thick + 0.02);
      ctx.events.push({ type: 'impact', pos: p.pos.clone(), normal: dir.clone(), material });
      return;
    }
  }
  p.alive = false;
  p.pos.copy(end);
}

/** Advance target stun, passive regeneration, spawn guard, and dummy respawns. */
export function stepTargets(targets: Target[], dt: number) {
  for (const tg of targets) {
    if (tg.stun) tg.stun = tg.alive ? Math.max(0, tg.stun - dt) : 0;
    if (tg.regen && tg.alive) {
      tg.calm = (tg.calm ?? REGEN.delay) + dt;
      if (tg.calm >= REGEN.delay && tg.hp < MAX_HP) tg.hp = Math.min(MAX_HP, tg.hp + REGEN.rate * dt);
    }
    if (tg.guard && ((tg.guard.t -= dt) <= 0 || !tg.alive || tg.center.distanceTo(tg.guard.from) > SPAWN_GUARD.radius)) tg.guard = null;
    if (!tg.alive && tg.respawnIn > 0) {
      tg.respawnIn -= dt;
      if (tg.respawnIn <= 0) {
        tg.respawnIn = 0;
        tg.alive = true;
        tg.hp = MAX_HP;
      }
    }
  }
}

/** Advance all active projectiles, resolve hits/ricochets/bounces, cap noise list, and prune dead projectiles. */
export function stepProjectiles(ctx: ProjectileContext, dt: number) {
  for (const p of ctx.projectiles) {
    if (!p.alive) continue;
    const def = WEAPONS[p.weapon];
    p.age += dt;
    const isWallOnlyCrossbow = p.weapon === 'crossbow' && (p.chargeLevel ?? 0) >= 2;
    if (def.fuse && p.age >= def.fuse) {
      ctx.explode(p);
      continue;
    }
    if ((!isWallOnlyCrossbow && p.age > def.life) || p.pos.length() > ctx.map.killRadius * 1.5 || (isWallOnlyCrossbow && p.age > 300)) {
      p.alive = false;
      continue;
    }
    if (p.resting) continue;
    _acc.copy(p.down).multiplyScalar(DEFAULT_MOVEMENT.gravity * def.gravityScale);
    ctx.wind.felt(ctx.time, p.down, _wind).multiplyScalar(def.windScale * ctx.windMul);
    if (def.drag) {
      // bullets: quadratic air drag against the moving air (the wind is the air's velocity here, m/s)
      _rel.copy(p.vel).sub(_wind);
      _acc.addScaledVector(_rel, -def.drag * _rel.length());
    } else _acc.add(_wind); // grenades: the wind pushes them along (Worms style)
    p.vel.addScaledVector(_acc, dt);
    _a.copy(p.pos);
    _b.copy(p.pos).addScaledVector(p.vel, dt);

    const wh = ctx.rayWorld(_a, _b);
    const grenade = !!def.fuse;

    if (isWallOnlyCrossbow) {
      // Pierces all targets and crystals along the path up to the wall (if any)
      const maxT = wh ? wh.t : 1;
      const targetEnd = _a.clone().lerp(_b, maxT);
      let targetLoops = 0;
      while (targetLoops++ < 32) {
        const th = ctx.rayTargets(p, _a, targetEnd);
        if (!th || th.t > 1) break;
        p.hitTargets ??= new Set<number>();
        p.hitTargets.add(th.target.id);
        const hitPos = _a.clone().lerp(targetEnd, th.t);
        const energy = energyLeft(def, p.vel.length());
        const baseDmg = p.customDamage ?? def.damage;
        const pushMul = p.customPush ?? def.push;
        ctx.damage(th.target, Math.max(1, Math.round(baseDmg * energy * (th.head ? def.headMul : 1))), p.owner, th.head, hitPos,
          { raw: def.raw, from: _push2.copy(hitPos).addScaledVector(p.vel, -1 / Math.max(1, p.vel.length())), pushMul, weapon: p.weapon });
      }
      let crystalLoops = 0;
      while (crystalLoops++ < 8) {
        const ch = ctx.rayCrystals(p.team, _a, targetEnd, p.hitCrystals);
        if (!ch || ch.t > 1) break;
        p.hitCrystals ??= new Set<string>();
        p.hitCrystals.add(ch.c.team);
        const hitPos = _a.clone().lerp(targetEnd, ch.t);
        const energy = energyLeft(def, p.vel.length());
        const baseDmg = p.customDamage ?? def.damage;
        ctx.hurtCrystal(ch.c, baseDmg * energy * (def.raw ? 1 : DAMAGE_SCALE), p.owner, p.origin, hitPos);
      }
      if (wh) {
        const end = _a.clone().lerp(_b, wh.t);
        handleBulletWorldHit(ctx, p, end, wh.normal, wh.handle);
        continue;
      }
      p.pos.copy(_b);
      continue;
    }

    const th = !grenade ? ctx.rayTargets(p, _a, _b) : null;
    const ch = !grenade ? ctx.rayCrystals(p.team, _a, _b) : null;
    const tEnd = Math.min(wh ? wh.t : 1, th ? th.t : 1, ch ? ch.t : 1);
    const end = _a.clone().lerp(_b, tEnd);
    if (def.explodeOnHit && (wh || th || ch)) {
      p.pos.copy(end);
      if (wh && tEnd === wh.t) p.pos.addScaledVector(wh.normal, 0.15);
      ctx.explode(p);
      continue;
    }
    if (ch && tEnd === ch.t) {
      p.alive = false;
      p.pos.copy(end);
      const energy = energyLeft(def, p.vel.length());
      const baseDmg = p.customDamage ?? def.damage;
      const crystalMul = p.weapon === 'rocket' ? 0.5 : 1;
      ctx.hurtCrystal(ch.c, baseDmg * energy * (def.raw ? 1 : DAMAGE_SCALE) * crystalMul, p.owner, p.origin, end);
      continue;
    }
    if (th && (!wh || th.t <= wh.t)) {
      p.pos.copy(end);
      const energy = energyLeft(def, p.vel.length());
      const baseDmg = p.customDamage ?? def.damage;
      const pushMul = p.customPush ?? def.push;
      const hitDmg = p.weapon === 'revolver'
        ? (p.ricochets > 0 ? REVOLVER_RICOCHET_DAMAGE : def.damage)
        : Math.max(1, Math.round(baseDmg * energy * (th.head ? def.headMul : 1)));
      ctx.damage(th.target, hitDmg, p.owner, th.head, end,
        { raw: def.raw, from: _push2.copy(end).addScaledVector(p.vel, -1 / Math.max(1, p.vel.length())), pushMul, weapon: p.weapon });
      if (p.weapon === 'revolver') {
        p.hitTargets ??= new Set<number>();
        p.hitTargets.add(th.target.id);
        let nextTarget: Target | null = null;
        let bestDist = REVOLVER_RICOCHET_RANGE;
        for (const cand of ctx.targets) {
          if (!cand.alive || cand.id === p.owner || cand.team === p.team || p.hitTargets.has(cand.id) || cand.npc === 'car') continue;
          const d = end.distanceTo(cand.center);
          if (d < bestDist && ctx.lineOfSight(end, cand.center)) {
            bestDist = d;
            nextTarget = cand;
          }
        }
        if (nextTarget) {
          p.ricochets++;
          p.customDamage = REVOLVER_RICOCHET_DAMAGE;
          p.age = 0;
          p.vel.copy(nextTarget.center).sub(end).normalize().multiplyScalar(def.speed);
          ctx.events.push({ type: 'ricochet', pos: end.clone(), normal: p.vel.clone().normalize() });
          continue;
        }
      }
      p.alive = false;
      continue;
    }
    if (wh) {
      if (!grenade) {
        handleBulletWorldHit(ctx, p, end, wh.normal, wh.handle);
        continue;
      }
      // grenade bounce
      const n = wh.normal;
      const vn = p.vel.dot(n);
      p.pos.copy(end).addScaledVector(n, 0.06);
      if (vn < 0) {
        p.vel.addScaledVector(n, -(1 + def.bounce) * vn);
        // a floor grips: most of the sliding speed is lost (a grenade does not roll on for metres); walls just damp
        if (n.dot(p.down) < -0.7) p.vel.addScaledVector(_rel.copy(p.vel).addScaledVector(n, -p.vel.dot(n)), -GRENADE_GRIP);
        else p.vel.multiplyScalar(0.8);
        if (-vn > 1.5) ctx.events.push({ type: 'bounce', pos: p.pos.clone(), speed: -vn });
        if (n.dot(p.down) < -0.7 && p.vel.length() < 1.2) {
          p.resting = true;
          p.vel.set(0, 0, 0);
        }
      }
      continue;
    }
    p.pos.copy(_b);
  }
  // nobody listening (no NPCs): do not let the list grow
  if (ctx.noises.length > 64) ctx.noises.splice(0, ctx.noises.length - 64);
  // forget dead projectiles
  for (let i = ctx.projectiles.length - 1; i >= 0; i--) if (!ctx.projectiles[i].alive) ctx.projectiles.splice(i, 1);
}
