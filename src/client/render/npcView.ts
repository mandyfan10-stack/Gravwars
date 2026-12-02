import {
  BoxGeometry, BufferGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  PerspectiveCamera, Quaternion, Scene, SphereGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { upOf } from '../../shared/math';
import { NPC, Npc, NpcCar, NpcManager } from '../../shared/npcs';
import type { GameAssets } from './assets';
import { bakeMeshes } from './bake';
import { bottleMeshes } from './pickupView';
import { CHAR_LOD, PlayerModel } from './playerModel';

/** Bums: worn brown coat, dirt; gangs: dark clothes with a deep purple accent. */
const LOOK = { bum: { color: 0x6a5a44, grime: 0.85 }, gang: { color: 0x4b2a5c, grime: 0 } };
const CORPSE_TIME = 1.4;
/** Indicators (? / !) only for NPCs this close. */
const MARK_RANGE = 40;
const MARK_RANGE_SQ = MARK_RANGE * MARK_RANGE;
/** Marker height over the character's centre, m. */
const MARK_HEIGHT = 1.15;
const _p = new Vector3();
const _up = new Vector3();
const _d = new Vector3();

interface View {
  npc: Npc;
  model: PlayerModel;
  bottle: Group | null;
  hp: number;
  shots: number;
  throws: number;
  /** After a throw: the swing plays out before the pistol comes back. */
  throwT: number;
  corpseT: number;
  lastPos: Vector3;
  lastFrame: Quaternion;
  lastYaw: number;
  mark: HTMLElement;
  markShown: boolean;
  markText: string;
  markClass: string;
  markOpacity: string;
  markFill: string;
}

interface CarView {
  car: NpcCar;
  group: Group;
  bodyMat: MeshLambertMaterial;
  wheels: Mesh[];
  puffs: { mesh: Mesh; mat: MeshBasicMaterial; phase: number }[];
  color: number;
}

const _carYawQ = new Quaternion();
const _yAxis = new Vector3(0, 1, 0);

interface CarAssets {
  bodyGeo: BufferGeometry;
  detailsGeo: BufferGeometry;
  detailsMat: MeshLambertMaterial;
  lightsGeo: BufferGeometry;
  lightsMat: MeshBasicMaterial;
  wheelGeo: BufferGeometry;
  wheelMat: MeshLambertMaterial;
  puffGeo: BufferGeometry;
}

let cachedCarAssets: CarAssets | null = null;
function getCarAssets(): CarAssets {
  if (cachedCarAssets) return cachedCarAssets;

  const chassis = new BoxGeometry(1.7, 0.55, 3.4).translate(0, -0.35, 0);
  const cabin = new BoxGeometry(1.48, 0.5, 1.75).translate(0, 0.14, 0.15);
  const bodyGeo = mergeGeometries([chassis, cabin], false)!;
  chassis.dispose();
  cabin.dispose();
  bodyGeo.userData.shared = true;

  const darkMat = new MeshLambertMaterial({ color: 0x22262b });
  const glassMat = new MeshLambertMaterial({ color: 0x7ba5b8 });
  const detailsTmp = new Group();
  const detailPartGeos: BufferGeometry[] = [
    new BoxGeometry(1.52, 0.36, 1.55),
    new BoxGeometry(1.76, 0.22, 0.2),
    new BoxGeometry(1.76, 0.22, 0.2),
  ];
  const glass = new Mesh(detailPartGeos[0], glassMat);
  glass.position.set(0, 0.15, 0.15);
  const bumperF = new Mesh(detailPartGeos[1], darkMat);
  bumperF.position.set(0, -0.48, -1.7);
  const bumperB = new Mesh(detailPartGeos[2], darkMat);
  bumperB.position.set(0, -0.48, 1.7);
  detailsTmp.add(glass, bumperF, bumperB);
  const detailsMat = new MeshLambertMaterial({ vertexColors: true });
  const detailsBaked = bakeMeshes(detailsTmp, detailsMat)!;
  for (const g of detailPartGeos) g.dispose();
  darkMat.dispose();
  glassMat.dispose();
  const detailsGeo = detailsBaked.geometry;
  detailsGeo.userData.shared = true;
  detailsMat.userData.shared = true;

  const headMat = new MeshBasicMaterial({ color: 0xfff3b8 });
  const tailMat = new MeshBasicMaterial({ color: 0xff4433 });
  const lightsTmp = new Group();
  const lightGeo = new BoxGeometry(0.28, 0.16, 0.08);
  for (const sx of [-0.58, 0.58]) {
    const hl = new Mesh(lightGeo, headMat);
    hl.position.set(sx, -0.28, -1.71);
    const tl = new Mesh(lightGeo, tailMat);
    tl.position.set(sx, -0.28, 1.71);
    lightsTmp.add(hl, tl);
  }
  const lightsMat = new MeshBasicMaterial({ vertexColors: true });
  const lightsBaked = bakeMeshes(lightsTmp, lightsMat)!;
  lightGeo.dispose();
  headMat.dispose();
  tailMat.dispose();
  const lightsGeo = lightsBaked.geometry;
  lightsGeo.userData.shared = true;
  lightsMat.userData.shared = true;

  const wheelGeo = new CylinderGeometry(0.34, 0.34, 0.26, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  wheelGeo.userData.shared = true;
  const wheelMat = new MeshLambertMaterial({ color: 0x22262b });
  wheelMat.userData.shared = true;
  const puffGeo = new SphereGeometry(0.22, 6, 5);
  puffGeo.userData.shared = true;

  cachedCarAssets = { bodyGeo, detailsGeo, detailsMat, lightsGeo, lightsMat, wheelGeo, wheelMat, puffGeo };
  return cachedCarAssets;
}

function buildCarGroup(color: number): { group: Group; bodyMat: MeshLambertMaterial; wheels: Mesh[]; puffs: CarView['puffs'] } {
  const a = getCarAssets();
  const g = new Group();
  const bodyMat = new MeshLambertMaterial({ color });
  g.add(
    new Mesh(a.bodyGeo, bodyMat),
    new Mesh(a.detailsGeo, a.detailsMat),
    new Mesh(a.lightsGeo, a.lightsMat),
  );
  const wheels: Mesh[] = [];
  for (const [wx, wz] of [[-0.82, -1.05], [0.82, -1.05], [-0.82, 1.05], [0.82, 1.05]]) {
    const w = new Mesh(a.wheelGeo, a.wheelMat);
    w.position.set(wx, -0.6, wz);
    g.add(w);
    wheels.push(w);
  }
  const puffs: CarView['puffs'] = [];
  for (let i = 0; i < 4; i++) {
    const mat = new MeshBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.7 });
    const mesh = new Mesh(a.puffGeo, mat);
    mesh.visible = false;
    g.add(mesh);
    puffs.push({ mesh, mat, phase: i * 0.25 });
  }
  return { group: g, bodyMat, wheels, puffs };
}

/**
 * City NPCs in street clothes (bums: a worn coat, beanie and beard, a bottle while drinking; gang: hoodie, jeans, a
 * pistol) and NPC cars driving around the islands. Over NPC heads: "?" while they are getting suspicious of you, "!" once they come for you.
 */
export class NpcView {
  private readonly views: View[];
  private readonly carViews: CarView[];

  constructor(scene: Scene, private npcs: NpcManager, assets: GameAssets, private playerId = 0) {
    const layer = document.getElementById('markers')!;
    this.views = npcs.npcs.map((npc) => {
      const look = LOOK[npc.kind];
      const model = new PlayerModel(assets, look.color, npc.kind === 'gang' ? 'pistol' : 'fists', look.grime, npc.kind);
      let bottle: Group | null = null;
      if (npc.kind === 'bum') {
        bottle = bottleMeshes();
        // in the right hand, neck up
        bottle.scale.setScalar(1.2);
        bottle.rotation.z = -Math.PI / 2;
        bottle.position.set(0, -0.12, 0.03);
        bottle.visible = false;
        model.bone('handR').add(bottle);
      }
      scene.add(model.group);
      const mark = document.createElement('div');
      mark.className = 'npc-mark';
      mark.style.display = 'none';
      layer.append(mark);
      return {
        npc, model, bottle, hp: npc.target.hp, shots: 0, throws: 0, throwT: 0, corpseT: 0,
        lastPos: new Vector3(), lastFrame: new Quaternion(), lastYaw: 0, mark,
        markShown: false, markText: '', markClass: 'npc-mark', markOpacity: '', markFill: '',
      };
    });
    this.carViews = npcs.cars.map((car) => {
      const { group, bodyMat, wheels, puffs } = buildCarGroup(car.color);
      scene.add(group);
      return { car, group, bodyMat, wheels, puffs, color: car.color };
    });
  }

  update(dt: number, alpha: number, camera: PerspectiveCamera) {
    const farSq = CHAR_LOD.far * CHAR_LOD.far;
    for (const cv of this.carViews) {
      const car = cv.car;
      if (car.state === 'dead') {
        cv.group.visible = false;
        continue;
      }
      if (car.prevPos.distanceToSquared(car.pos) > 36) _p.copy(car.pos);
      else _p.lerpVectors(car.prevPos, car.pos, alpha);
      if (_p.distanceToSquared(CHAR_LOD.eye) > farSq) {
        cv.group.visible = false;
        continue;
      }
      cv.group.visible = true;
      if (cv.color !== car.color) {
        cv.color = car.color;
        cv.bodyMat.color.setHex(car.color);
      }
      const hpRatio = car.aggroMaxHp > 0 ? Math.max(0, Math.min(1, car.target.hp / car.aggroMaxHp)) : 1;
      if (car.state === 'crashing') {
        const rate = 14 + (1 - hpRatio) * 20;
        cv.bodyMat.emissive.setHex(Math.floor(car.crashT * rate) % 2 === 0 ? 0x7a1e08 : 0x260600);
      } else if (car.state === 'vanishing') {
        cv.bodyMat.emissive.setHex(0x164a5e);
      } else {
        cv.bodyMat.emissive.setHex(0x000000);
      }
      // Visual-only 3D smoke & fire damage feedback on aggressive / damaged cars
      const showSmoke = car.state === 'crashing' || (car.state === 'drive' && car.fleeT > 0);
      for (let i = 0; i < cv.puffs.length; i++) {
        const pf = cv.puffs[i];
        pf.mesh.visible = showSmoke;
        if (!showSmoke) continue;
        pf.phase = (pf.phase + dt * (1.6 + (1 - hpRatio) * 1.4)) % 1;
        const k = pf.phase;
        pf.mesh.position.set(((i % 2) - 0.5) * 0.35, 0.1 + k * 1.35, -1.05 + k * 0.75);
        pf.mesh.scale.setScalar((0.6 + k * 1.2) * (1 + (1 - hpRatio) * 0.65));
        const fire = car.state === 'crashing' && (hpRatio < 0.32 || (hpRatio < 0.68 && i % 2 === 0));
        pf.mat.color.setHex(fire ? (k < 0.4 ? 0xffaa2b : 0xff4c1a) : (hpRatio < 0.5 ? 0x2a2a2e : 0x777b82));
        pf.mat.opacity = (1 - k) * (fire ? 0.9 : 0.65);
      }
      const vanishK = car.state === 'vanishing' ? Math.max(0.02, Math.min(1, car.vanishT / 1.1)) : 1;
      cv.group.position.copy(_p).addScaledVector(car.up, (car.scale * vanishK - 1) * 0.6 + (car.state === 'vanishing' ? (1 - vanishK) * 0.65 : 0));
      cv.group.scale.setScalar(car.scale * vanishK);
      _carYawQ.setFromAxisAngle(_yAxis, car.yaw + (car.state === 'vanishing' ? (1 - vanishK) * 4.5 : 0));
      cv.group.quaternion.copy(car.quat).multiply(_carYawQ);
      const spin = car.vel.length() * dt * 2.5;
      for (const w of cv.wheels) w.rotation.x -= spin;
    }

    const w = window.innerWidth, h = window.innerHeight;
    for (const v of this.views) {
      const n = v.npc;
      const m = v.model;
      if (n.state === 'dead' || !n.target.alive) {
        if (v.markShown) { v.mark.style.display = 'none'; v.markShown = false; }
        if (v.hp > 0) { v.hp = 0; v.corpseT = CORPSE_TIME; m.hit(); m.die(); }
        v.corpseT -= dt;
        m.group.visible = v.corpseT > 0;
        if (m.group.visible) { m.setPose(v.lastPos, v.lastFrame, v.lastYaw); m.update(dt, null); }
        continue;
      }
      if (v.hp === 0) m.revive();
      if (n.target.hp < v.hp) m.hit();
      v.hp = n.target.hp;
      m.group.visible = true;
      const s = n.sim.state;
      if (n.prevPos.distanceToSquared(s.pos) > 25) _p.copy(s.pos);
      else _p.lerpVectors(n.prevPos, s.pos, alpha);
      m.setPose(_p, s.frame, s.yaw);
      v.lastPos.copy(_p);
      v.lastFrame.copy(s.frame);
      v.lastYaw = s.yaw;
      upOf(s.frame, _up);
      const vUp = s.vel.dot(_up);
      let fired = n.shotsTotal !== v.shots;
      v.shots = n.shotsTotal;
      // gang: the pistol up with a growing glint while winding up a burst; a grenade in hand before a throw
      if (n.kind === 'gang') {
        const threw = n.throwsTotal !== v.throws;
        v.throws = n.throwsTotal;
        if (threw) { v.throwT = 0.5; fired = true; m.release(); }
        v.throwT = Math.max(0, v.throwT - dt);
        const nade = (n.fire === 'windup' && n.throwing) || v.throwT > 0;
        if (nade && m.held !== 'grenade') m.setHeld('grenade');
        else if (!nade && m.held !== 'pistol') m.setHeld('pistol');
        const winding = n.fire === 'windup' && !n.throwing;
        const meleeSpark = n.fire === 'meleeWindup';
        m.setGlint(meleeSpark ? 1 : winding ? 1 - n.windT / NPC.gang.windup : n.fire === 'burst' ? 1 : 0);
      }
      if (v.bottle) v.bottle.visible = n.state === 'drink';
      m.update(dt, { speed: Math.sqrt(Math.max(0, s.vel.lengthSq() - vUp * vUp)), grounded: s.onGround, vUp, fired });

      // suspicion marker over the head; dazed (bottle): a spinning ring of dots instead
      const a = this.npcs.awareness(n, this.playerId);
      const stun = (n.target.stun ?? 0) > 0;
      if ((a < 0.08 && !stun) || _d.copy(_p).sub(camera.position).lengthSq() > MARK_RANGE_SQ) {
        if (v.markShown) { v.mark.style.display = 'none'; v.markShown = false; }
        continue;
      }
      _d.copy(_p).addScaledVector(_up, MARK_HEIGHT).project(camera);
      if (_d.z > 1) {
        if (v.markShown) { v.mark.style.display = 'none'; v.markShown = false; }
        continue;
      }
      const hostile = n.foe?.id === this.playerId;
      // winding up at you: the "!" turns into a pulsing red warning (a burst or a grenade is coming)
      const aiming = hostile && n.fire !== 'free';
      const txt = stun ? '' : hostile ? '!' : '?';
      const cls = `npc-mark${stun ? ' stun' : aiming ? ' hostile aim' : hostile ? ' hostile' : ''}`;
      const op = hostile || stun ? '1' : String(0.35 + a * 0.65);
      const fill = `${Math.round(a * 100)}%`;
      if (!v.markShown) { v.mark.style.display = ''; v.markShown = true; }
      if (v.markText !== txt) { v.mark.textContent = txt; v.markText = txt; }
      if (v.markClass !== cls) { v.mark.className = cls; v.markClass = cls; }
      if (v.markOpacity !== op) { v.mark.style.opacity = op; v.markOpacity = op; }
      if (v.markFill !== fill) { v.mark.style.setProperty('--fill', fill); v.markFill = fill; }
      v.mark.style.transform = `translate(${((_d.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-_d.y * 0.5 + 0.5) * h).toFixed(1)}px)`;
    }
  }
}
