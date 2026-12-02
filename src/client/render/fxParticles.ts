import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, IcosahedronGeometry, Mesh,
  MeshBasicMaterial, PlaneGeometry, PointLight, Points, PointsMaterial, SphereGeometry, Sprite, SpriteMaterial,
  TorusGeometry, Vector3,
} from 'three';
import { pixelDot, pixelPuff, pixelSplat } from './pixelart';

const MAX_SPARKS = 1400;
const MAX_DROPS = 900;
const MAX_SMOKE = 140;
const MAX_SPLATS = 28;
const Z = new Vector3(0, 0, 1);

const _b = new Vector3();
const _d = new Vector3();
const _v = new Vector3();
const _c = new Color();

interface Blast { mesh: Mesh; core: Mesh; ring: Mesh; wave: Mesh; t: number; radius: number; alive: boolean }
interface Puff { sprite: Sprite; vel: Vector3; t: number; life: number; size: number; alive: boolean }
interface Splat { mesh: Mesh; t: number }

/** Manages additive sparks, blood drops & ground splats, smoke puffs, blast spheres, and explosion lights. */
export class FxParticles {
  private sparks: Points;
  private sPos: Float32Array;
  private sCol: Float32Array;
  private sVel: Float32Array;
  private sLife: Float32Array;
  private sBase: Float32Array;
  private sNext = 0;
  private sActive = false;

  private drops: Points;
  private dPos: Float32Array;
  private dCol: Float32Array;
  private dVel: Float32Array;
  private dLife: Float32Array;
  private dBase: Float32Array;
  private dNext = 0;
  private dActive = false;

  private puffs: Puff[] = [];
  private puffTex = pixelPuff(16);
  private splats: Splat[] = [];
  private splatNext = 0;
  private blasts: Blast[] = [];
  private lights: { light: PointLight; t: number }[] = [];

  /** Finds the ground under a point along `down` (blood splats land there). Set by the game. */
  ground: (pos: Vector3, down: Vector3) => { pos: Vector3; normal: Vector3 } | null = () => null;

  constructor(group: Group, private readonly down: Vector3) {
    const dotTex = pixelDot(8);

    const geo = new BufferGeometry();
    this.sPos = new Float32Array(MAX_SPARKS * 3);
    this.sCol = new Float32Array(MAX_SPARKS * 3);
    this.sVel = new Float32Array(MAX_SPARKS * 3);
    this.sLife = new Float32Array(MAX_SPARKS);
    this.sBase = new Float32Array(MAX_SPARKS * 4);
    geo.setAttribute('position', new BufferAttribute(this.sPos, 3));
    geo.setAttribute('color', new BufferAttribute(this.sCol, 3));
    this.sparks = new Points(geo, new PointsMaterial({
      size: 0.08, map: dotTex, alphaTest: 0.02, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false,
    }));
    this.sparks.frustumCulled = false;
    this.sparks.visible = false;
    group.add(this.sparks);

    const dgeo = new BufferGeometry();
    this.dPos = new Float32Array(MAX_DROPS * 3);
    for (let i = 0; i < MAX_DROPS; i++) this.dPos[i * 3 + 1] = 1e6;
    this.dCol = new Float32Array(MAX_DROPS * 3);
    this.dVel = new Float32Array(MAX_DROPS * 3);
    this.dLife = new Float32Array(MAX_DROPS);
    this.dBase = new Float32Array(MAX_DROPS * 2);
    dgeo.setAttribute('position', new BufferAttribute(this.dPos, 3));
    dgeo.setAttribute('color', new BufferAttribute(this.dCol, 3));
    this.drops = new Points(dgeo, new PointsMaterial({ size: 0.12, map: dotTex, alphaTest: 0.35, vertexColors: true, transparent: true, depthWrite: false }));
    this.drops.frustumCulled = false;
    this.drops.visible = false;
    group.add(this.drops);

    for (let i = 0; i < MAX_SMOKE; i++) {
      const sprite = new Sprite(new SpriteMaterial({ map: this.puffTex, transparent: true, depthWrite: false, opacity: 0 }));
      sprite.visible = false;
      group.add(sprite);
      this.puffs.push({ sprite, vel: new Vector3(), t: 0, life: 1, size: 1, alive: false });
    }

    const splatGeo = new PlaneGeometry(1, 1);
    const splatTex = pixelSplat(32);
    for (let i = 0; i < MAX_SPLATS; i++) {
      const mesh = new Mesh(splatGeo, new MeshBasicMaterial({
        map: splatTex, color: new Color(0.48, 0.025, 0.03), transparent: true, depthWrite: false, side: DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      mesh.visible = false;
      mesh.renderOrder = 1;
      group.add(mesh);
      this.splats.push({ mesh, t: 0 });
    }

    const blastGeo = new IcosahedronGeometry(1, 2);
    const ringGeo = new SphereGeometry(1, 24, 12);
    const waveGeo = new TorusGeometry(1, 0.07, 8, 28);
    for (let i = 0; i < 8; i++) {
      const mesh = new Mesh(blastGeo, new MeshBasicMaterial({ color: new Color(4.2, 1.45, 0.32), transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
      const core = new Mesh(blastGeo, new MeshBasicMaterial({ color: new Color(7.5, 5.8, 3.2), transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
      const ring = new Mesh(ringGeo, new MeshBasicMaterial({ color: new Color(1.2, 0.85, 0.55), transparent: true, depthWrite: false, opacity: 0.35 }));
      const wave = new Mesh(waveGeo, new MeshBasicMaterial({ color: new Color(4.5, 2.4, 0.8), transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
      mesh.visible = core.visible = ring.visible = wave.visible = false;
      group.add(mesh, core, ring, wave);
      this.blasts.push({ mesh, core, ring, wave, t: 0, radius: 1, alive: false });
    }
    // constant number of lights → no shader recompiles when explosions happen
    for (let i = 0; i < 2; i++) {
      const light = new PointLight(0xff9830, 0, 26, 1.5);
      group.add(light);
      this.lights.push({ light, t: 1 });
    }
  }

  spark(pos: Vector3, vel: Vector3, color: Color, life: number) {
    this.sActive = true;
    this.sparks.visible = true;
    const i = this.sNext;
    this.sNext = (this.sNext + 1) % MAX_SPARKS;
    pos.toArray(this.sPos, i * 3);
    vel.toArray(this.sVel, i * 3);
    this.sLife[i] = life;
    this.sBase[i * 4] = color.r;
    this.sBase[i * 4 + 1] = color.g;
    this.sBase[i * 4 + 2] = color.b;
    this.sBase[i * 4 + 3] = life;
  }

  burst(pos: Vector3, normal: Vector3 | null, n: number, speed: number, color: Color, life = 0.4) {
    for (let k = 0; k < n; k++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
      if (normal) {
        if (_d.dot(normal) < 0) _d.reflect(normal);
        _d.addScaledVector(normal, 0.6).normalize();
      }
      this.spark(pos, _d.multiplyScalar(speed * (0.3 + Math.random() * 0.7)), color, life * (0.5 + Math.random() * 0.5));
    }
  }

  /** Blood drops flying out of `pos` (along `dir` if given, else all round). */
  bleed(pos: Vector3, dir: Vector3 | null, n: number, speed: number, life = 0.9) {
    this.dActive = true;
    this.drops.visible = true;
    for (let k = 0; k < n; k++) {
      const i = this.dNext;
      this.dNext = (this.dNext + 1) % MAX_DROPS;
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
      if (dir) _d.addScaledVector(dir, 1.3).normalize();
      _d.multiplyScalar(speed * (0.25 + Math.random() * 0.75)).addScaledVector(this.down, -speed * 0.25);
      pos.toArray(this.dPos, i * 3);
      _d.toArray(this.dVel, i * 3);
      this.dLife[i] = this.dBase[i * 2 + 1] = life * (0.55 + Math.random() * 0.55);
      this.dBase[i * 2] = 0.42 + Math.random() * 0.36; // vivid arterial to dark crimson
    }
  }

  /** A soft puff (smoke, mist, dust): grows and fades over `life` s. */
  puff(pos: Vector3, vel: Vector3, size: number, life: number, color: Color, opacity = 0.6) {
    const p = this.puffs.find((x) => !x.alive) ?? this.puffs.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    p.alive = true;
    p.t = 0;
    p.life = life;
    p.size = size;
    p.vel.copy(vel);
    p.sprite.position.copy(pos);
    p.sprite.visible = true;
    const m = p.sprite.material as SpriteMaterial;
    m.color.copy(color);
    m.userData.opacity = opacity;
    m.rotation = Math.random() * Math.PI * 2;
  }

  /** A blood stain on the ground under `pos` (only on valid ground surfaces aligned with gravity). */
  private splat(pos: Vector3, size: number) {
    const g = this.ground(pos, this.down);
    if (!g || g.normal.lengthSq() < 0.5 || g.normal.dot(this.down) > -0.75) return;
    const s = this.splats[this.splatNext];
    this.splatNext = (this.splatNext + 1) % MAX_SPLATS;
    s.t = 0;
    s.mesh.visible = true;
    s.mesh.position.copy(g.pos).addScaledVector(g.normal, 0.03);
    s.mesh.quaternion.setFromUnitVectors(Z, g.normal);
    s.mesh.rotateZ(Math.random() * Math.PI * 2);
    s.mesh.scale.setScalar(size);
    (s.mesh.material as MeshBasicMaterial).opacity = 0.85;
  }

  /**
   * A body bursting into blood (`k` = how big: 1 for a fighter, less for a city NPC): a fine crimson mist, a spray of
   * drops, and flat stains on the ground beneath.
   */
  blood(pos: Vector3, k = 1) {
    this.bleed(pos, null, Math.round(130 * k), 6.5 * Math.sqrt(k), 0.95);
    this.bleed(pos, _v.copy(this.down).negate(), Math.round(50 * k), 4.5, 1.05);
    for (let i = 0; i < Math.round(4 * k); i++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(1.2);
      this.puff(_b.copy(pos).addScaledVector(_d, 0.18), _d, 0.45 + Math.random() * 0.35 * k, 0.38 + Math.random() * 0.22,
        _c.setRGB(0.52, 0.035, 0.04), 0.42);
    }
    this.splat(pos, 1.35 * k + 0.35);
    for (let i = 0; i < Math.round(3 * k); i++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(1.4);
      this.splat(_b.copy(pos).add(_d), 0.45 + Math.random() * 0.65);
    }
  }

  /** Trigger explosion spheres, flash light, sparks, and smoke plumes. */
  spawnBlast(pos: Vector3, radius: number) {
    const b = this.blasts.find((x) => !x.alive) ?? this.blasts[0];
    b.alive = true;
    b.t = 0;
    b.radius = radius;
    b.mesh.position.copy(pos);
    b.core.position.copy(pos);
    b.ring.position.copy(pos);
    b.wave.position.copy(pos);
    b.wave.quaternion.setFromUnitVectors(Z, _v.copy(this.down).negate());
    b.mesh.visible = b.core.visible = b.ring.visible = b.wave.visible = true;
    const l = this.lights.reduce((x, y) => (x.t > y.t ? x : y));
    l.t = 0;
    l.light.position.copy(pos);
    this.burst(pos, null, 130, 16, _c.setRGB(6, 3.1, 0.95), 0.85);
    this.burst(pos, null, 55, 9, _c.setRGB(4.5, 1.3, 0.25), 1.1);
    this.burst(pos, null, 40, 6, _c.setRGB(0.95, 0.82, 0.68), 1.35);
    // fiery flash clouds + dark rolling smoke cloud
    for (let i = 0; i < 6; i++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(radius * 0.55);
      this.puff(_b.copy(pos).addScaledVector(_d, 0.25), _d, radius * (0.65 + Math.random() * 0.45), 0.55 + Math.random() * 0.3,
        _c.setRGB(1.8, 0.72, 0.2), 0.85);
    }
    for (let i = 0; i < 12; i++) {
      _d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(radius * 0.85);
      const into = _d.dot(this.down);
      if (into > 0) _d.addScaledVector(this.down, -2 * into);
      _d.addScaledVector(this.down, -1.0);
      this.puff(_b.copy(pos).addScaledVector(_d, 0.35), _d, radius * (0.95 + Math.random() * 0.65), 1.8 + Math.random() * 1.0,
        _c.setRGB(0.32, 0.30, 0.28), 0.8);
    }
  }

  update(dt: number) {
    // explosions
    for (const b of this.blasts) {
      if (!b.alive) continue;
      b.t += dt;
      const k = b.t / 0.55;
      if (k >= 1) {
        b.alive = false;
        b.mesh.visible = b.core.visible = b.ring.visible = b.wave.visible = false;
        continue;
      }
      const e = 1 - (1 - k) ** 3;
      b.mesh.scale.setScalar(b.radius * (0.3 + 0.65 * e));
      (b.mesh.material as MeshBasicMaterial).opacity = (1 - k) ** 1.4;
      b.core.scale.setScalar(b.radius * (0.18 + 0.38 * e));
      (b.core.material as MeshBasicMaterial).opacity = Math.max(0, 1 - k * 1.6);
      b.ring.scale.setScalar(b.radius * (0.45 + 0.9 * e));
      (b.ring.material as MeshBasicMaterial).opacity = 0.4 * (1 - k);
      b.wave.scale.setScalar(b.radius * (0.25 + 1.15 * e));
      (b.wave.material as MeshBasicMaterial).opacity = 0.75 * (1 - k) ** 1.6;
    }
    for (const l of this.lights) {
      l.t += dt;
      l.light.intensity = l.t < 0.6 ? 340 * (1 - l.t / 0.6) ** 2 : 0;
    }

    // sparks
    if (this.sActive) {
      const g = 9;
      let anyAlive = false;
      for (let i = 0; i < MAX_SPARKS; i++) {
        if (this.sLife[i] <= 0) {
          this.sCol[i * 3] = this.sCol[i * 3 + 1] = this.sCol[i * 3 + 2] = 0;
          continue;
        }
        this.sLife[i] -= dt;
        const j = i * 3;
        this.sVel[j] += this.down.x * g * dt;
        this.sVel[j + 1] += this.down.y * g * dt;
        this.sVel[j + 2] += this.down.z * g * dt;
        const drag = 1 - 2.5 * dt;
        this.sVel[j] *= drag;
        this.sVel[j + 1] *= drag;
        this.sVel[j + 2] *= drag;
        this.sPos[j] += this.sVel[j] * dt;
        this.sPos[j + 1] += this.sVel[j + 1] * dt;
        this.sPos[j + 2] += this.sVel[j + 2] * dt;
        const f = Math.max(0, this.sLife[i] / this.sBase[i * 4 + 3]);
        this.sCol[j] = this.sBase[i * 4] * f;
        this.sCol[j + 1] = this.sBase[i * 4 + 1] * f;
        this.sCol[j + 2] = this.sBase[i * 4 + 2] * f;
        if (this.sLife[i] > 0) anyAlive = true;
      }
      this.sparks.geometry.attributes.position.needsUpdate = true;
      this.sparks.geometry.attributes.color.needsUpdate = true;
      if (!anyAlive) {
        this.sActive = false;
        this.sparks.visible = false;
      }
    }

    // blood drops: heavier, they fall and darken (hidden by moving far away once dry)
    if (this.dActive) {
      let anyAlive = false;
      for (let i = 0; i < MAX_DROPS; i++) {
        const j = i * 3;
        if (this.dLife[i] <= 0) {
          if (this.dPos[j + 1] !== 1e6) { this.dPos[j] = this.dPos[j + 2] = 0; this.dPos[j + 1] = 1e6; }
          continue;
        }
        this.dLife[i] -= dt;
        this.dVel[j] += this.down.x * 16 * dt;
        this.dVel[j + 1] += this.down.y * 16 * dt;
        this.dVel[j + 2] += this.down.z * 16 * dt;
        const drag = 1 - 1.2 * dt;
        for (let a = 0; a < 3; a++) { this.dVel[j + a] *= drag; this.dPos[j + a] += this.dVel[j + a] * dt; }
        const f = Math.max(0, this.dLife[i] / this.dBase[i * 2 + 1]);
        const r = this.dBase[i * 2] * (0.55 + 0.45 * f);
        this.dCol[j] = r;
        this.dCol[j + 1] = r * 0.04;
        this.dCol[j + 2] = r * 0.05;
        if (this.dLife[i] > 0) anyAlive = true;
      }
      this.drops.geometry.attributes.position.needsUpdate = true;
      this.drops.geometry.attributes.color.needsUpdate = true;
      if (!anyAlive) {
        this.dActive = false;
        this.drops.visible = false;
      }
    }

    // smoke / mist puffs: drift, slow down, grow, fade
    for (const p of this.puffs) {
      if (!p.alive) continue;
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) { p.alive = false; p.sprite.visible = false; continue; }
      p.vel.multiplyScalar(1 - 2 * dt);
      p.sprite.position.addScaledVector(p.vel, dt);
      p.sprite.scale.setScalar(p.size * (0.5 + 0.9 * Math.sqrt(k)));
      const m = p.sprite.material as SpriteMaterial;
      m.opacity = (m.userData.opacity as number) * (1 - k) * Math.min(1, k * 8);
    }
    // stains dry out slowly and fade after half a minute
    for (const s of this.splats) {
      if (!s.mesh.visible) continue;
      s.t += dt;
      if (s.t > 40) { s.mesh.visible = false; continue; }
      if (s.t > 30) (s.mesh.material as MeshBasicMaterial).opacity = 0.92 * (40 - s.t) / 10;
    }
  }

  dispose() {
    this.puffTex.dispose();
    this.blasts.length = 0;
    this.lights.length = 0;
    this.puffs.length = 0;
    this.splats.length = 0;
  }
}
