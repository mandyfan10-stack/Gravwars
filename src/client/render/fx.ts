import { Color, Group, NormalBlending, Scene, Vector3 } from 'three';
import type { Block } from '../../shared/blocks';
import type { Combat, CombatEvent } from '../../shared/combat';
import { getTeam, TeamId } from '../../shared/teams';
import { FxParticles } from './fxParticles';
import { FxProjectiles } from './fxProjectiles';

const _b = new Vector3();
const _d = new Vector3();
const _v = new Vector3();
const _s = new Vector3();
const _c = new Color();
const _right = new Vector3();

/**
 * Tracers, rockets, grenades, explosions, sparks, blood, all driven by combat events. Sparks are additive (they
 * glow); blood and smoke are not.
 */
export class Fx {
  readonly group = new Group();
  /** Down direction for cosmetic particles (the local player's gravity). */
  readonly down = new Vector3(0, -1, 0);
  private readonly particles: FxParticles;
  private readonly projectiles: FxProjectiles;

  /** People who bleed when hit (players and bots: `true`; NPCs bleed a little less). */
  bleeds: (target: number) => number = () => 1;

  constructor(scene: Scene) {
    scene.add(this.group);
    this.particles = new FxParticles(this.group, this.down);
    this.projectiles = new FxProjectiles(this.group);
  }

  /** Finds the ground under a point along `down` (blood splats land there). Set by the game. */
  get ground() {
    return this.particles.ground;
  }

  set ground(fn: (pos: Vector3, down: Vector3) => { pos: Vector3; normal: Vector3 } | null) {
    this.particles.ground = fn;
  }

  spark(pos: Vector3, vel: Vector3, color: Color, life: number) {
    this.particles.spark(pos, vel, color, life);
  }

  burst(pos: Vector3, normal: Vector3 | null, n: number, speed: number, color: Color, life = 0.4) {
    this.particles.burst(pos, normal, n, speed, color, life);
  }

  /** A soft puff (smoke, mist, dust): grows and fades over `life` s. */
  puff(pos: Vector3, vel: Vector3, size: number, life: number, color: Color, opacity = 0.6) {
    this.particles.puff(pos, vel, size, life, color, opacity);
  }

  /**
   * A body bursting into blood (`k` = how big: 1 for a fighter, less for a city NPC): a fine crimson mist, a spray of
   * drops, and flat stains on the ground beneath.
   */
  blood(pos: Vector3, k = 1) {
    this.particles.blood(pos, k);
  }

  /** Register where the local player's bullets visually start. */
  setMuzzle(projectileId: number, eye: Vector3, muzzle: Vector3) {
    this.projectiles.setMuzzle(projectileId, eye, muzzle);
  }

  handle(e: CombatEvent) {
    if (e.type === 'impact') {
      // by material: wood splinters, stone grit, metal sparks; the map's concrete gives a puff of dust and a few sparks
      const m = e.material;
      if (m === 'wood') this.burst(e.pos, e.normal, 10, 3, new Color(0.62, 0.42, 0.24), 0.5);
      else if (m === 'metal') this.burst(e.pos, e.normal, 18, 8, new Color(4, 2.8, 1.3), 0.25);
      else {
        this.burst(e.pos, e.normal, 8, 6, new Color(3.4, 2.4, 1.2), 0.22);
        this.burst(e.pos, e.normal, 7, 1.6, m === 'stone' ? new Color(0.62, 0.62, 0.6) : new Color(0.5, 0.47, 0.42), 0.6);
      }
      this.puff(e.pos, _v.copy(e.normal).multiplyScalar(0.6), 0.45, 0.5, _c.setRGB(0.55, 0.52, 0.48), 0.35);
    } else if (e.type === 'ricochet') {
      this.burst(e.pos, e.normal, 14, 9, new Color(4, 3, 1.5), 0.2);
    } else if (e.type === 'fizzle') {
      this.burst(e.pos, null, 14, 3, new Color(2, 0.8, 3.5), 0.5);
    } else if (e.type === 'hit' && e.target !== 0) { // nothing in the local player's own face
      const k = this.bleeds(e.target);
      if (k > 0) this.particles.bleed(e.pos, null, Math.round((e.head ? 26 : 14) * k), e.head ? 4 : 3, 0.6);
      // a city NPC killed: a smaller burst here (fighters burst from the body, see BotView.onDeath)
      if (e.killed && k > 0 && k < 1) this.blood(e.pos, k);
      this.burst(e.pos, null, e.head ? 10 : 5, 3, e.head ? new Color(4, 1.2, 0.6) : new Color(2.4, 0.5, 0.4), 0.25);
    } else if (e.type === 'melee' && e.pos) {
      const kick = e.kind === 'kick';
      // knuckles / a boot on someone: a dust ring and a little blood; on a wall: dust
      this.burst(e.pos, null, kick ? 14 : 8, kick ? 4 : 2.5, new Color(1.6, 1.4, 1.2), 0.3);
      for (let i = 0; i < (kick ? 4 : 2); i++) {
        _d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2);
        this.puff(e.pos, _d, kick ? 0.9 : 0.6, 0.45, _c.setRGB(0.75, 0.72, 0.68), 0.4);
      }
    } else if (e.type === 'bounce') {
      this.burst(e.pos, null, 3, 1.5, new Color(1.5, 1.2, 0.8), 0.25);
    } else if (e.type === 'crystal') {
      // shards in the team's colour; a far shot just glances off
      const c = new Color(getTeam(e.team as TeamId).color).multiplyScalar(e.far ? 1.2 : 4);
      this.burst(e.pos, null, e.far ? 6 : 18, e.far ? 2 : 5, c, e.far ? 0.25 : 0.5);
      if (!e.far) this.burst(e.pos, null, 8, 7, new Color(4, 4, 4), 0.2);
    } else if (e.type === 'explode') {
      this.particles.spawnBlast(e.pos, e.radius);
    }
  }

  /** Wall / ramp / floor destruction effect: bursts splinters, chunks, sparks and dust across the piece volume. */
  blockBreak(b: Block) {
    const mat = b.material;
    const mainCol = mat === 'wood' ? new Color(0.75, 0.52, 0.28) : mat === 'stone' ? new Color(0.68, 0.66, 0.62) : new Color(3.8, 2.8, 1.4);
    const subCol = mat === 'wood' ? new Color(0.52, 0.35, 0.18) : mat === 'stone' ? new Color(0.48, 0.46, 0.44) : new Color(0.62, 0.68, 0.75);
    const dustCol = mat === 'wood' ? new Color(0.65, 0.52, 0.36) : mat === 'stone' ? new Color(0.62, 0.60, 0.56) : new Color(0.52, 0.56, 0.62);
    for (let i = 0; i < 42; i++) {
      _b.set(
        (Math.random() * 2 - 1) * b.half.x * 0.85,
        (Math.random() * 2 - 1) * b.half.y * 0.85,
        (Math.random() * 2 - 1) * b.half.z * 0.85,
      ).applyQuaternion(b.quat).add(b.center);
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize()
        .multiplyScalar(2.5 + Math.random() * 5.5)
        .addScaledVector(this.down, -1.8);
      this.spark(_b, _d, i % 3 === 0 ? subCol : mainCol, 0.45 + Math.random() * 0.45);
    }
    for (let i = 0; i < 7; i++) {
      _b.set(
        (Math.random() * 2 - 1) * b.half.x * 0.6,
        (Math.random() * 2 - 1) * b.half.y * 0.6,
        (Math.random() * 2 - 1) * b.half.z * 0.6,
      ).applyQuaternion(b.quat).add(b.center);
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(1.4).addScaledVector(this.down, -0.6);
      this.puff(_b, _d, 1.1 + Math.random() * 0.7, 0.75 + Math.random() * 0.45, dustCol, 0.55);
    }
  }

  /** Crate or barrel destruction effect. */
  crateBreak(pos: Vector3, kind: 'crate' | 'barrel') {
    const col = kind === 'crate' ? new Color(0.78, 0.54, 0.28) : new Color(3.6, 2.5, 1.2);
    this.burst(pos, _v.copy(this.down).negate(), 32, 5.5, col, 0.65);
    for (let i = 0; i < 4; i++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(1.2);
      this.puff(_b.copy(pos).addScaledVector(_d, 0.2), _d, 0.85 + Math.random() * 0.4, 0.65, _c.setRGB(0.62, 0.52, 0.38), 0.5);
    }
  }

  /** Bandit melee telegraph spark (0.5 s before the dash strike). */
  meleeSpark(pos: Vector3) {
    this.burst(pos, null, 28, 5.5, new Color(6, 4.2, 1.1), 0.38);
    this.burst(pos, null, 12, 3.2, new Color(5, 1.4, 0.4), 0.45);
  }

  /** Bandit melee dash frontal strike effect. */
  meleeStrike(pos: Vector3, dir: Vector3) {
    this.burst(pos, dir, 34, 8, new Color(5, 2.2, 0.6), 0.35);
    this.puff(pos, _v.copy(dir).multiplyScalar(2.5), 1.35, 0.45, _c.setRGB(0.85, 0.72, 0.58), 0.5);
  }

  /** Water splash when jumping or falling into a pond/fountain. */
  waterSplash(pos: Vector3, speed: number) {
    const scale = Math.min(2.2, Math.max(0.6, speed / 8));
    const up = _v.copy(this.down).negate();
    this.burst(pos, up, Math.round(28 * scale), 4.5 * scale, new Color(0.75, 0.92, 1.05), 0.55);
    this.burst(pos, up, Math.round(14 * scale), 2.8 * scale, new Color(1.0, 1.0, 1.0), 0.42);
    for (let i = 0; i < 6; i++) {
      _d.set((Math.random() - 0.5) * 3.5, 0, (Math.random() - 0.5) * 3.5).addScaledVector(up, 1.1 * scale);
      this.puff(pos, _d, 0.9 * scale, 0.65, _c.setRGB(0.82, 0.94, 1.0), 0.45);
    }
  }

  /** Jetpack thruster flames, sparks, and heat smoke emitted downward from twin nozzles. */
  jetpackThrust(pos: Vector3, down: Vector3, vel: Vector3, heatRatio: number, dt: number) {
    _d.copy(down).normalize();
    _right.crossVectors(_d, Math.abs(_d.x) < 0.9 ? _v.set(1, 0, 0) : _v.set(0, 0, 1)).normalize();
    const hot = Math.max(0, Math.min(1, heatRatio));
    const spawnCount = hot > 0.72 ? 5 : 3;
    for (let s = 0; s < spawnCount; s++) {
      const side = (s % 2 === 0 ? -0.18 : 0.18);
      _b.copy(pos).addScaledVector(_d, 0.25).addScaledVector(_right, side);
      _v.copy(_d).multiplyScalar(7.5 + hot * 5.5 + Math.random() * 2.5)
        .addScaledVector(vel, 0.25)
        .add(_s.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.6));
      const col = hot > 0.78
        ? _c.setRGB(6.5, 1.8, 0.4)
        : hot > 0.45
        ? _c.setRGB(5.2, 3.2, 0.6)
        : _c.setRGB(1.8, 4.4, 6.2);
      this.spark(_b, _v, col, 0.16 + Math.random() * 0.1);
    }
    if (Math.random() < dt * (18 + hot * 22)) {
      _b.copy(pos).addScaledVector(_d, 0.45);
      _v.copy(_d).multiplyScalar(3.2).add(_s.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.9));
      const sc = hot > 0.75 ? _c.setRGB(0.85, 0.48, 0.32) : _c.setRGB(0.75, 0.78, 0.85);
      this.puff(_b, _v, 0.55 + hot * 0.45, 0.45 + hot * 0.3, sc, 0.45);
    }
  }

  /** Car vanish despawn effect after idling untouched. */
  carVanish(pos: Vector3) {
    this.burst(pos, _v.copy(this.down).negate(), 26, 4.2, new Color(0.65, 0.9, 1.0), 0.5);
    for (let i = 0; i < 5; i++) {
      _d.set(Math.random() - 0.5, 0.4, Math.random() - 0.5).multiplyScalar(2);
      this.puff(pos, _d, 1.3, 0.75, _c.setRGB(0.75, 0.85, 0.92), 0.45);
    }
  }

  update(dt: number, combat: Combat, time: number) {
    this.projectiles.update(dt, combat, this.particles);
    this.particles.update(dt);
    void time;
    void NormalBlending;
  }

  /** Free pooled meshes/materials/textures that may not currently be attached to `group`. */
  dispose() {
    this.projectiles.dispose();
    this.particles.dispose();
  }
}
