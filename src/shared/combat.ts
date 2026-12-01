import { Vector3 } from 'three';
import { executeKick, executeMelee, MeleeContext } from './combat/melee';
import { ProjectileContext, spawnVolley, stepProjectiles, stepTargets } from './combat/projectiles';
import {
  crystalAxis, crystalDistance, crystalInReach, lineOfSight, rayCrystals, rayTargets, rayWorld, targetsInReach,
  wallThickness,
} from './combat/queries';
import {
  BulletMaterial, CombatEvent, CRYSTAL, Crystal, DAMAGE_SCALE, DamageCause, DamageOpts, Faction, FALL, HIT_PUSH,
  HitSource, MAX_HP, NOISE, Noise, Projectile, SPAWN_GUARD, Target,
} from './combatTypes';
import { PLAYER_RADIUS } from './constants';
import { MATCH_RULES } from './lobby';
import type { MapData } from './map';
import type { PhysicsWorld, Rapier } from './physics';
import type { Props } from './props';
import { WeaponId, WEAPONS } from './weapons';
import { Wind } from './wind';

export * from './combatTypes';

const DUMMY_RESPAWN = 3;
const _push = new Vector3();

/**
 * Projectiles, wind, damage. Deterministic given the same inputs, so it can run as client prediction
 * and on the authoritative server.
 */
export class Combat {
  readonly wind: Wind;
  readonly projectiles: Projectile[] = [];
  readonly targets: Target[] = [];
  readonly events: CombatEvent[] = [];
  /** Shots, explosions and punches since the NPC manager last looked (it clears the list). */
  readonly noises: Noise[] = [];
  time = 0;
  /** Global wind multiplier (0 = calm; debug / tests). */
  windMul = 1;
  /** Non-host network client mode: simulates projectile flight & visual impacts without mutating authoritative HP/blocks/crystals. */
  visualOnly = false;
  private nextId = 1;
  onWorldDamage: (handle: number, damage: number) => void = () => {};
  onExplosion: (pos: Vector3, radius: number, damage: number) => void = () => {};
  /** Material of a world collider for bullets (placed blocks); null = map geometry, not penetrable. */
  materialOf: (handle: number) => BulletMaterial | null = () => null;
  /** Loose crates and barrels: shots and blasts push them, a kick sends them flying. */
  props: Props | null = null;
  /** Team crystals (match beds) and what to do when one is hurt (`damage` already final). */
  crystals: Crystal[] = [];
  onCrystal: (c: Crystal, damage: number, owner: number) => void = () => {};
  /** Somebody was killed by `owner` (bots get their reward here). */
  onKill: (victim: Target, owner: number) => void = () => {};
  /** Every projectile of the last shot (a shotgun fires several). */
  readonly volley: Projectile[] = [];
  /** Handles of character-controller colliders: rays pass through them (capsules are tested analytically). */
  private readonly characters = new Set<number>();
  /** Ray filter that skips every character capsule. */
  readonly notCharacter = (c: { handle: number }) => !this.characters.has(c.handle);

  private readonly meleeCtx: MeleeContext;
  private readonly projCtx: ProjectileContext;

  constructor(private R: Rapier, private world: PhysicsWorld, private map: MapData,
    /** Character-controller colliders to ignore (projectiles test player capsules analytically). */
    characters: { handle: number }[] = [], windSeed = 2024) {
    this.wind = new Wind(windSeed);
    for (const c of characters) this.addCharacter(c);

    this.meleeCtx = {
      get visualOnly() { return self.visualOnly; },
      noises: this.noises,
      events: this.events,
      get props() { return self.props; },
      target: (id) => this.target(id),
      unguard: (owner) => this.unguard(owner),
      inReach: (owner, from, dir, reach, cos) => this.inReach(owner, from, dir, reach, cos),
      rayTargets: (p, from, to) => this.rayTargets(p, from, to),
      rayWorld: (from, to) => this.rayWorld(from, to),
      crystalInReach: (owner, eye, dir, reach) => crystalInReach(this.crystals, (id) => this.target(id), owner, eye, dir, reach),
      damage: (tg, amount, owner, head, pos, opts) => this.damage(tg, amount, owner, head, pos, opts),
      hurtCrystal: (c, damage, owner, from, pos) => this.hurtCrystal(c, damage, owner, from, pos),
      onWorldDamage: (handle, damage) => this.onWorldDamage(handle, damage),
    };

    const self = this;
    this.projCtx = {
      map: this.map,
      wind: this.wind,
      get windMul() { return self.windMul; },
      get time() { return self.time; },
      get visualOnly() { return self.visualOnly; },
      projectiles: this.projectiles,
      volley: this.volley,
      targets: this.targets,
      events: this.events,
      noises: this.noises,
      get props() { return self.props; },
      materialOf: (handle) => this.materialOf(handle),
      onWorldDamage: (handle, damage) => this.onWorldDamage(handle, damage),
      peekNextId: () => this.nextId,
      allocId: () => this.nextId++,
      target: (id) => this.target(id),
      unguard: (owner) => this.unguard(owner),
      rayWorld: (from, to) => this.rayWorld(from, to),
      rayTargets: (p, from, to) => this.rayTargets(p, from, to),
      rayCrystals: (team, from, to, skip) => rayCrystals(this.crystals, team, from, to, skip),
      lineOfSight: (from, to, margin) => this.lineOfSight(from, to, margin),
      wallThickness: (handle, entry, dir) => wallThickness(this.R, this.world, handle, entry, dir),
      damage: (tg, amount, owner, head, pos, opts) => this.damage(tg, amount, owner, head, pos, opts),
      hurtCrystal: (c, damage, owner, from, pos) => this.hurtCrystal(c, damage, owner, from, pos),
      explode: (p) => this.explode(p),
    };
  }

  addCharacter(collider: { handle: number }) {
    this.characters.add(collider.handle);
  }

  removeCharacter(collider: { handle: number }) {
    this.characters.delete(collider.handle);
  }

  /** Clear line between two points (character capsules do not block). */
  lineOfSight(from: Vector3, to: Vector3, margin = 0.3) {
    return lineOfSight(this.R, this.world, this.notCharacter, from, to, margin);
  }

  target(id: number) {
    return this.targets.find((t) => t.id === id);
  }

  /** Give a freshly spawned target its spawn protection. */
  guard(tg: Target) {
    tg.guard = { from: tg.center.clone(), t: SPAWN_GUARD.time };
  }

  /** Shooting / punching / throwing ends your own spawn protection. */
  private unguard(owner: number) {
    const t = this.target(owner);
    if (t) t.guard = null;
  }

  /** Emit a purely visual/audio explosion triggered by an authoritative host event. */
  visualExplode(pos: Vector3, radius: number) {
    this.events.push({ type: 'explode', pos: pos.clone(), radius });
  }

  /**
   * Fire a gun / throw a grenade. Several pellets (shotgun) go out in a fixed pattern over the cone: one in the
   * middle, the rest on a ring turned a little differently every shot (deterministic per shot). Returns the first.
   */
  fire(weapon: WeaponId, owner: number, origin: Vector3, dir: Vector3, ownerVel: Vector3, down: Vector3, chargeT = 0, teamOverride?: Faction | null) {
    return spawnVolley(this.projCtx, weapon, owner, origin, dir, ownerVel, down, chargeT, teamOverride);
  }

  /** Fire a gun / throw a grenade, or punch with the fists. */
  use(weapon: WeaponId, owner: number, eye: Vector3, dir: Vector3, ownerVel: Vector3, down: Vector3, chargeT = 0, teamOverride?: Faction | null): Projectile | null {
    if (WEAPONS[weapon].speed === 0) {
      this.melee(weapon, owner, eye, dir);
      return null;
    }
    return this.fire(weapon, owner, eye, dir, ownerVel, down, chargeT, teamOverride);
  }

  /**
   * Targets within `reach` of `from` (to the capsule surface) inside the cone around `dir` (cos of the half-angle),
   * not behind a wall, nearest first. One right on the line counts whatever the cone.
   */
  inReach(owner: number, from: Vector3, dir: Vector3, reach: number, cos: number): { target: Target; pos: Vector3; dist: number }[] {
    return targetsInReach(this.R, this.world, this.notCharacter, this.targets, (id) => this.target(id), owner, from, dir, reach, cos);
  }

  /**
   * Punch: lands on everyone within reach in front (splash), each one shoved back. Nobody there: the first wall /
   * crate along the view takes it.
   */
  melee(weapon: WeaponId, owner: number, eye: Vector3, dir: Vector3) {
    executeMelee(this.meleeCtx, weapon, owner, eye, dir);
  }

  /**
   * Kick (V): from the hip, along the ground the attacker stands on, a wide cone. Everyone in it takes KICK.damage HP
   * and flies back; crates and barrels fly off. Returns how many living targets it got (the caller sets the cooldown).
   */
  kick(owner: number, eye: Vector3, dir: Vector3, up: Vector3): number {
    return executeKick(this.meleeCtx, owner, eye, dir, up);
  }

  rayWorld(from: Vector3, to: Vector3) {
    return rayWorld(this.R, this.world, this.notCharacter, from, to);
  }

  rayTargets(p: Pick<Projectile, 'owner' | 'team'> & { radius?: number; skipCars?: boolean; hitTargets?: Set<number> }, from: Vector3, to: Vector3) {
    return rayTargets(this.targets, (id) => this.target(id), p, from, to);
  }

  /** How far `p` is from a crystal (its axis): the 5 m rule. */
  crystalDistance(c: Crystal, p: Vector3) {
    return crystalDistance(c, p);
  }

  /**
   * A shot / blow reaches an enemy crystal: it hurts only if the attacker (`from`: where the shot left, where the
   * fist is) is within CRYSTAL.range of it.
   */
  private hurtCrystal(c: Crystal, damage: number, owner: number, from: Vector3, pos: Vector3) {
    if (this.visualOnly) return;
    const far = this.crystalDistance(c, from) > CRYSTAL.range;
    const dmg = far ? 0 : Math.round(damage * 10) / 10;
    this.events.push({ type: 'crystal', team: c.team, owner, pos: pos.clone(), damage: dmg, far });
    if (dmg > 0) this.onCrystal(c, dmg, owner);
  }

  /**
   * Hurt a target. `amount` is the listed damage (scaled by DAMAGE_SCALE unless `opts.raw`); the hit also shoves the
   * target away from the attacker (HIT_PUSH).
   */
  damage(tg: Target, amount: number, owner: number, head: boolean, pos: Vector3, opts: DamageOpts = {}) {
    if (this.visualOnly || !tg.alive) return;
    if (tg.guard) {
      this.events.push({ type: 'guarded', target: tg.id, pos: pos.clone() });
      return;
    }
    const ruleMul = opts.cause === 'fall' ? 1 : MATCH_RULES.damage;
    const dmg = opts.raw
      ? Math.round(amount * ruleMul * 10) / 10
      : Math.round(amount * DAMAGE_SCALE * ruleMul * 10) / 10;
    tg.hp = Math.max(0, tg.hp - dmg);
    tg.calm = 0;
    let killed = tg.hp <= 0.05;
    if (killed && tg.armor) {
      tg.armor = false;
      const maxHp = tg.maxHp ?? MAX_HP * MATCH_RULES.playerHp;
      tg.hp = Math.round(50 * (maxHp / MAX_HP));
      killed = false;
      tg.onArmorBreak?.();
      this.events.push({ type: 'armorBreak', target: tg.id, pos: pos.clone() });
    }
    if (killed) tg.hp = 0;
    tg.onHit?.(owner, dmg);
    if (!opts.noPush && owner !== tg.id && tg.onImpulse) {
      const from = opts.from ?? this.target(owner)?.center ?? pos;
      const dir = _push.copy(tg.center).sub(from);
      dir.addScaledVector(tg.up, -dir.dot(tg.up));
      if (dir.lengthSq() < 1e-6) dir.copy(tg.center).sub(pos).addScaledVector(tg.up, -_push.dot(tg.up));
      if (dir.lengthSq() > 1e-6) {
        const inAir = tg.airborne ? tg.airborne() : false;
        const airMul = inAir ? HIT_PUSH.airMul : 1;
        const cap = inAir ? HIT_PUSH.maxAir : HIT_PUSH.max;
        const lift = inAir ? HIT_PUSH.airLift : HIT_PUSH.lift;
        const v = Math.min(cap, Math.max(HIT_PUSH.min, dmg * HIT_PUSH.perHp) * (opts.pushMul ?? 1) * airMul);
        tg.onImpulse(dir.normalize().addScaledVector(tg.up, lift).multiplyScalar(v));
      }
    }
    if (killed) {
      tg.alive = false;
      if (tg.respawnIn >= 0) tg.respawnIn = DUMMY_RESPAWN;
      this.onKill(tg, owner);
    }
    this.events.push({ type: 'hit', target: tg.id, owner, damage: dmg, head, killed, pos: pos.clone(), cause: opts.cause, weapon: opts.weapon });
  }

  /** Fall damage for a landing at `speed` m/s (FALL); returns the damage dealt. */
  fall(tg: Target, speed: number): number {
    if (this.visualOnly) return 0;
    const raw = Math.round((speed - FALL.safe) * FALL.perMs);
    const dmg = Math.min(FALL.maxDmg, raw);
    if (dmg <= 0 || !tg.alive || tg.guard) return 0;
    this.damage(tg, dmg, tg.id, false, tg.center, { raw: true, noPush: true, cause: 'fall' });
    return dmg;
  }

  /** Trigger an explosion at `pos` with the given radius, damage, knockback and blockDamage. */
  triggerExplosion(
    pos: Vector3, owner: number, team: Faction | null, radius: number, damage: number,
    knockback: number, blockDamage: number, selfMul = 0.4, raw = false, weapon: HitSource = 'rocket', origin = pos,
  ) {
    if (this.visualOnly) return;
    this.events.push({ type: 'explode', pos: pos.clone(), radius });
    this.noises.push({ pos: pos.clone(), radius: NOISE.grenade, owner });
    this.onExplosion(pos.clone(), radius, blockDamage);
    this.props?.explosion(pos, radius * 1.6, knockback * 0.8, damage);
    // an enemy crystal in the blast: intact blocks / walls shield it; hurt if the thrower / shooter stands close to it now
    for (const c of this.crystals) {
      if (!c.alive || c.team === team || !team || team.includes(':')) continue;
      const d = this.crystalDistance(c, pos) - CRYSTAL.radius;
      if (d > radius) continue;
      const hitPos = crystalAxis(c, pos);
      const axisDist = hitPos.distanceTo(pos);
      if (axisDist > 1e-4) {
        const los = this.rayWorld(pos, hitPos);
        if (los && los.t * axisDist < axisDist - CRYSTAL.radius - 0.25) continue;
      }
      const k = Math.max(0, 1 - Math.max(0, d) / radius);
      const from = this.target(owner)?.center ?? origin;
      const crystalMul = weapon === 'rocket' ? 0.5 : 1;
      this.hurtCrystal(c, damage * (0.3 + 0.7 * k) * (raw ? 1 : DAMAGE_SCALE) * crystalMul, owner, from, hitPos);
    }
    for (const tg of this.targets) {
      if (!tg.alive || tg.guard || (tg.team === team && tg.id !== owner)) continue;
      const r = tg.radius ?? PLAYER_RADIUS;
      const d = tg.center.distanceTo(pos);
      if (d > radius + r) continue;
      // line of sight: walls protect
      const los = this.rayWorld(pos, tg.center);
      if (los && los.t * d < d - 0.6) continue;
      const k = Math.max(0, 1 - Math.max(0, d - r) / radius);
      const mul = tg.id === owner ? selfMul : 1;
      const dmg = Math.round(damage * (0.3 + 0.7 * k) * mul);
      if (tg.onImpulse) {
        const dir = tg.center.clone().sub(pos);
        if (dir.lengthSq() < 1e-4) dir.copy(tg.up);
        dir.normalize().addScaledVector(tg.up, 0.35).normalize();
        tg.onImpulse(dir.multiplyScalar(knockback * (0.35 + 0.65 * k)));
      }
      const cause: DamageCause | undefined = weapon === 'car' ? 'car' : weapon === 'jetpack' ? 'jetpack' : weapon === 'crystal' ? 'crystal' : undefined;
      this.damage(tg, dmg, owner, false, tg.center, { noPush: true, raw, weapon, cause });
    }
  }

  private explode(p: Projectile) {
    const def = WEAPONS[p.weapon];
    p.alive = false;
    this.triggerExplosion(p.pos, p.owner, p.team, def.radius, def.damage, def.knockback, def.blockDamage, def.selfMul, def.raw, p.weapon, p.origin);
  }

  tick(dt: number) {
    this.time += dt;
    if (!this.visualOnly) stepTargets(this.targets, dt);
    stepProjectiles(this.projCtx, dt);
  }
}
