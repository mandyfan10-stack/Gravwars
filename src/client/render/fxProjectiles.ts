import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, Quaternion,
  SphereGeometry, Sprite, SpriteMaterial, Vector3,
} from 'three';
import type { Combat } from '../../shared/combat';
import { getTeam, TeamId } from '../../shared/teams';
import type { WeaponId } from '../../shared/weapons';
import type { FxParticles } from './fxParticles';
import { pixelDot } from './pixelart';

const MAX_TRACERS = 160;
const Z = new Vector3(0, 0, 1);

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3();
const _b = new Vector3();
const _d = new Vector3();
const _v = new Vector3();
const _c = new Color();
const _shooterUp = new Vector3();
const _right = new Vector3();
const _trueUp = new Vector3();
const _basisM = new Matrix4();

/**
 * Tracer colours: a white-hot core and a coloured glow around it, by gun. Pellets are short and orange, the rifle's
 * long and amber, the pistol's yellow.
 */
const TRACER: Partial<Record<WeaponId, { core: Color; glow: Color; len: number; width: number }>> = {
  pistol: { core: new Color(9, 8, 4.5), glow: new Color(2.6, 2.1, 0.6), len: 3.2, width: 0.035 },
  revolver: { core: new Color(11, 9.5, 6), glow: new Color(3.6, 2.4, 0.75), len: 5.5, width: 0.048 },
  rifle: { core: new Color(9, 6.5, 3), glow: new Color(3.2, 1.5, 0.35), len: 4.2, width: 0.035 },
  shotgun: { core: new Color(8, 5, 2.2), glow: new Color(3, 1.1, 0.25), len: 1.4, width: 0.03 },
  crossbow: { core: new Color(4.5, 9.2, 11), glow: new Color(0.8, 3.2, 5.2), len: 2.8, width: 0.06 },
};

/** Renders live bullet tracers, crossbow bolts, rockets, and blinking grenades. */
export class FxProjectiles {
  private cores: InstancedMesh;
  private glows: InstancedMesh;
  private heads: Points;
  private headPos = new Float32Array(MAX_TRACERS * 3);
  private headCol = new Float32Array(MAX_TRACERS * 3);
  /** Visual offset of a bullet that left the eye: makes it appear from the gun muzzle. */
  private muzzleOffset = new Map<number, { off: Vector3; start: Vector3 }>();
  private grenades = new Map<number, Mesh>();
  private grenadePool: Mesh[] = [];
  private grenadeGeo = new SphereGeometry(0.11, 12, 8);
  private grenadeMat = new MeshStandardMaterial({ color: 0x3d5a2a, roughness: 0.6, metalness: 0.3, emissive: new Color(0, 0, 0) });
  private rockets = new Map<number, Group>();
  private rocketPool: Group[] = [];

  constructor(private readonly group: Group) {
    const streak = new BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
    const tracerMat = (opacity: number) => new MeshBasicMaterial({ transparent: true, opacity, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
    this.cores = new InstancedMesh(streak, tracerMat(1), MAX_TRACERS);
    this.glows = new InstancedMesh(streak, tracerMat(0.4), MAX_TRACERS);
    for (const im of [this.cores, this.glows]) {
      im.frustumCulled = false;
      im.count = 0;
      im.setColorAt(0, new Color());
      group.add(im);
    }
    const headGeo = new BufferGeometry();
    headGeo.setAttribute('position', new BufferAttribute(this.headPos, 3));
    headGeo.setAttribute('color', new BufferAttribute(this.headCol, 3));
    this.heads = new Points(headGeo, new PointsMaterial({
      size: 0.32, map: pixelDot(8), vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    this.heads.frustumCulled = false;
    group.add(this.heads);
  }

  /** Register where the local player's bullets visually start. */
  setMuzzle(projectileId: number, eye: Vector3, muzzle: Vector3) {
    this.muzzleOffset.set(projectileId, { off: muzzle.clone().sub(eye), start: eye.clone() });
  }

  /** A rocket: olive body, warhead, fins and a flame at the back (pooled). */
  private rocketMesh(): Group {
    const g = this.rocketPool.pop();
    if (g) return g;
    const r = new Group();
    const body = new Mesh(new CylinderGeometry(0.045, 0.045, 0.42, 10).rotateX(Math.PI / 2), new MeshStandardMaterial({ color: 0x5c6440, roughness: 0.6 }));
    const nose = new Mesh(new ConeGeometry(0.045, 0.16, 10).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x3a3d2a, roughness: 0.5 }));
    nose.position.z = -0.29;
    const flame = new Mesh(new ConeGeometry(0.06, 0.5, 8, 1, true).rotateX(Math.PI / 2), new MeshBasicMaterial({
      color: new Color(6, 3, 0.8), transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    flame.position.z = 0.45;
    const glow = new Sprite(new SpriteMaterial({ map: pixelDot(8), color: new Color(5, 2.6, 0.9), blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
    glow.position.z = 0.28;
    glow.scale.setScalar(0.9);
    r.add(body, nose, flame, glow);
    r.userData.last = new Vector3();
    return r;
  }

  update(dt: number, combat: Combat, particles: FxParticles) {
    let n = 0;
    const live = new Set<number>();
    for (const p of combat.projectiles) {
      if (!p.alive) continue;
      live.add(p.id);
      const look = TRACER[p.weapon];
      if (look) {
        // a glowing streak behind the bullet, a bright head, sparks shed along the way
        if (n >= MAX_TRACERS) continue;
        const mo = this.muzzleOffset.get(p.id);
        _b.copy(p.pos);
        if (mo) {
          const k = Math.max(0, 1 - p.pos.distanceTo(mo.start) / 40);
          _b.addScaledVector(mo.off, k);
        }
        const sp = p.vel.length();
        const wX = p.weapon === 'crossbow' && p.radius ? Math.max(look.width, p.radius * 2) : look.width;
        const wY = p.weapon === 'crossbow' ? Math.max(look.width, wX * 0.24) : look.width;
        const len = p.weapon === 'crossbow' ? Math.max(0.65, wX * 0.65) : Math.min(look.len, p.age * sp + 0.25);
        _d.copy(p.vel).divideScalar(sp || 1);
        if (p.weapon === 'crossbow') {
          // Align particle orientation horizontally relative to the shooter's frame/up
          _shooterUp.copy(p.down).negate().normalize();
          _right.crossVectors(_shooterUp, _d);
          if (_right.lengthSq() < 1e-4) {
            _right.crossVectors(Math.abs(_d.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1), _d);
          }
          _right.normalize();
          _trueUp.crossVectors(_d, _right).normalize();
          _basisM.makeBasis(_right, _trueUp, _d);
          _q.setFromRotationMatrix(_basisM);
        } else {
          _q.setFromUnitVectors(Z, _d);
        }
        let coreCol = look.core;
        let glowCol = look.glow;
        if (p.weapon === 'crossbow' && p.team) {
          const tc = new Color(getTeam(p.team as TeamId).color);
          coreCol = tc.clone().lerp(_c.setRGB(1, 1, 1), 0.14).multiplyScalar(3.6);
          glowCol = tc.clone().multiplyScalar(2.6);
        }
        _m.compose(_b, _q, _s.set(wX, wY, len));
        this.cores.setMatrixAt(n, _m);
        this.cores.setColorAt(n, coreCol);
        _m.compose(_b, _q, _s.set(wX * (p.weapon === 'crossbow' ? 1.45 : 4), wY * 3.2, len * 1.15));
        this.glows.setMatrixAt(n, _m);
        this.glows.setColorAt(n, glowCol);
        _b.toArray(this.headPos, n * 3);
        glowCol.toArray(this.headCol, n * 3);
        if (Math.random() < dt * (p.weapon === 'crossbow' ? 55 : 30)) {
          _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.2 + wX).addScaledVector(_d, sp * 0.03);
          particles.spark(_b.clone().addScaledVector(_d, -Math.random() * len), _v, glowCol, 0.18);
        }
        n++;
      } else if (p.weapon === 'rocket') {
        let r = this.rockets.get(p.id);
        if (!r) {
          r = this.rocketMesh();
          r.userData.started = false;
          this.group.add(r);
          this.rockets.set(p.id, r);
        }
        // drawn from the launcher's muzzle at first (as bullets are), then on its true path
        const mo = this.muzzleOffset.get(p.id);
        r.position.copy(p.pos);
        if (mo) r.position.addScaledVector(mo.off, Math.max(0, 1 - p.pos.distanceTo(mo.start) / 25));
        _d.copy(p.vel).normalize();
        r.quaternion.setFromUnitVectors(_v.set(0, 0, -1), _d);
        const flame = r.children[2];
        flame.scale.set(1, 1, 0.8 + Math.random() * 0.5);
        // a smoke trail: a puff every ~0.6 m, none in the first metres (it would fill the shooter's view)
        const last = r.userData.last as Vector3;
        if (!Number.isFinite(r.position.x) || !Number.isFinite(r.position.y) || !Number.isFinite(r.position.z)) continue;
        if (!r.userData.started || !Number.isFinite(last.x) || !Number.isFinite(last.y) || !Number.isFinite(last.z)) {
          last.copy(r.position);
          r.userData.started = true;
        }
        const from = mo ? mo.start : last;
        const dist = last.distanceTo(r.position);
        if (!Number.isFinite(dist) || dist > 40) {
          last.copy(r.position);
        } else {
          let steps = 0;
          while (last.distanceTo(r.position) > 0.6 && steps++ < 24) {
            _s.copy(r.position).sub(last);
            const len = _s.length();
            if (!(len > 1e-4)) break;
            last.addScaledVector(_s, 0.6 / len);
            if (last.distanceTo(from) < 2.5) continue;
            _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5);
            particles.puff(last, _v, 0.6 + Math.random() * 0.3, 1.2 + Math.random() * 0.4, _c.setRGB(0.7, 0.68, 0.66), 0.6);
          }
        }
        for (let k = 0; k < 2; k++) {
          particles.spark(_b.copy(p.pos).addScaledVector(_d, -0.45), _v.copy(_d).multiplyScalar(-5).add(_s.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.6)),
            new Color(6, 2.8, 0.8), 0.3);
        }
      } else {
        let g = this.grenades.get(p.id);
        if (!g) {
          g = this.grenadePool.pop() ?? new Mesh(this.grenadeGeo, this.grenadeMat.clone());
          this.group.add(g);
          this.grenades.set(p.id, g);
        }
        g.position.copy(p.pos);
        g.rotation.x += dt * p.vel.length();
        const blink = Math.sin(p.age * (6 + p.age * 8)) > 0.3 ? 3 : 0;
        (g.material as MeshStandardMaterial).emissive.setRGB(blink, blink * 0.1, 0);
      }
    }
    this.cores.count = this.glows.count = n;
    for (const im of [this.cores, this.glows]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    this.heads.geometry.setDrawRange(0, n);
    this.heads.geometry.attributes.position.needsUpdate = true;
    this.heads.geometry.attributes.color.needsUpdate = true;
    for (const [id, g] of this.grenades) {
      if (live.has(id)) continue;
      this.group.remove(g);
      this.grenadePool.push(g);
      this.grenades.delete(id);
    }
    for (const [id, r] of this.rockets) {
      if (live.has(id)) continue;
      this.group.remove(r);
      this.rocketPool.push(r);
      this.rockets.delete(id);
    }
    for (const id of this.muzzleOffset.keys()) if (!live.has(id)) this.muzzleOffset.delete(id);
  }

  dispose() {
    this.grenadeGeo.dispose();
    this.grenadeMat.dispose();
    for (const g of this.rocketPool) {
      g.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material.dispose();
      });
    }
    this.grenadePool.length = 0;
    this.rocketPool.length = 0;
    this.grenades.clear();
    this.rockets.clear();
  }
}
