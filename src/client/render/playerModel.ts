import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, Object3D, Quaternion,
  Sprite, SpriteMaterial, Vector2, Vector3,
} from 'three';
import type { GameAssets } from './assets';
import { pixelGlint } from './pixelart';
import { crossbowModel, hookGunModel, launcherModel, pistolModel, revolverModel, rifleModel, shotgunModel } from './guns';
import { bakeMeshes } from './bake';
import { buildHuman, HumanRig, Outfit, solveArm } from './human';

/** Palette column (u range) of the red shades in the Kenney prop textures (flags, banners): they take the team colour. */
const TEAM_U: [number, number] = [0.6875, 0.75];
const FEET = -1.83 / 2;
const AY = new Vector3(0, 1, 0);

/** A hard little star of light: the glint of a raised gun barrel (shared by every model). */
let glintTex: CanvasTexture | null = null;
const glintTexture = () => {
  if (!glintTex) {
    glintTex = pixelGlint(15);
    glintTex.userData.shared = true;
  }
  return glintTex;
};

/** Hand grenade for the third-person models (metres), cached as shared baked geometry. */
let cachedGrenadeGeo: BufferGeometry | null = null;
function sharedGrenadeGeo(): BufferGeometry {
  if (cachedGrenadeGeo) return cachedGrenadeGeo;
  const g = new Group();
  const bodyGeo = new LatheGeometry([
    new Vector2(0, -0.05), new Vector2(0.034, -0.046), new Vector2(0.045, -0.02), new Vector2(0.046, 0.015),
    new Vector2(0.036, 0.04), new Vector2(0.018, 0.05), new Vector2(0, 0.05)], 8);
  const bodyMat = new MeshStandardMaterial({ color: 0x46592f, roughness: 0.6, flatShading: true });
  const capGeo = new CylinderGeometry(0.014, 0.016, 0.022, 6).translate(0, 0.058, 0);
  const capMat = new MeshStandardMaterial({ color: 0x55575c, roughness: 0.4, metalness: 0.6 });
  g.add(new Mesh(bodyGeo, bodyMat), new Mesh(capGeo, capMat));
  const baked = bakeMeshes(g, gunMaterial())!;
  bodyGeo.dispose(); bodyMat.dispose();
  capGeo.dispose(); capMat.dispose();
  cachedGrenadeGeo = baked.geometry;
  cachedGrenadeGeo.userData.shared = true;
  return cachedGrenadeGeo;
}

/**
 * Team uniform: recolours the red palette column with the team colour (keeping its shading) and adds a hit flash.
 * `grime` 0..1 makes the whole outfit dull, brownish and dirty (city bums).
 */
export function teamMaterial(src: MeshStandardMaterial, team: number, grime = 0) {
  const m = src.clone();
  delete m.userData.shared;
  m.roughness = 0.75;
  m.metalness = 0;
  m.userData.flash = { value: 0 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTeam = { value: new Color(team) };
    sh.uniforms.uFlash = m.userData.flash;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 uTeam; uniform float uFlash;\nvoid main() {')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float inCol = step(${TEAM_U[0].toFixed(4)}, vMapUv.x) * step(vMapUv.x, ${TEAM_U[1].toFixed(4)});
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(diffuseColor.rgb, uTeam * clamp(lum / 0.33, 0.45, 1.25), inCol);
          // armour column: a light team tint, readable from afar
          float armour = step(0.5625, vMapUv.x) * step(vMapUv.x, 0.625);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(vec3(1.0), uTeam * 1.6, 0.45), armour);
          ${grime > 0 ? `{
            float g = dot(diffuseColor.rgb, vec3(0.333));
            vec3 dull = mix(diffuseColor.rgb, vec3(g), 0.55) * vec3(0.78, 0.7, 0.58);
            // blotches from the model position: stains do not swim with the palette
            float n = fract(sin(dot(floor(vMapUv * 37.0), vec2(12.9898, 78.233))) * 43758.5453);
            diffuseColor.rgb = mix(diffuseColor.rgb, dull * (0.8 + 0.25 * n), ${grime.toFixed(2)});
          }` : ''}
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uFlash * 0.8);
        }`);
  };
  m.customProgramCacheKey = () => `team-uniform-${grime}`;
  m.userData.team = team;
  return m;
}

/** fists / none: empty hands (punching / standing behind a counter); grenade: the right arm up, about to throw. */
export type HeldItem = 'rifle' | 'pistol' | 'revolver' | 'shotgun' | 'crossbow' | 'rocket' | 'hook' | 'fists' | 'none' | 'grenade' | 'rod';
export type { Outfit } from './human';

export interface ModelState {
  /** Planar speed, m/s. */
  speed: number;
  grounded: boolean;
  /** Velocity along the player's up, m/s. */
  vUp: number;
  /** A shot was fired this frame. */
  fired: boolean;
}

/**
 * Level of detail for every character, set by the game each frame: `eye` = camera position. Beyond `far` a person
 * is not drawn and not animated; beyond `shadow` it casts no shadow.
 */
export const CHAR_LOD = { eye: new Vector3(), far: 180, mid: 55, shadow: 45 };

const _t = new Vector3();
const _t2 = new Vector3();
const _p = new Vector3();
const _gq = new Quaternion();
const LEFT = 0, RIGHT = 1;
/** Elbow directions (chest space): out to the side and down. */
const POLE_R = new Vector3(-1, -0.7, -0.3).normalize();
const POLE_L = new Vector3(1, -0.9, -0.2).normalize();
/** Where the guns sit (chest space, metres): long guns on the right shoulder, pistols in front, launcher over the shoulder. */
const RIFLE_AT = new Vector3(-0.1, 0.22, 0.3);
const ROCKET_AT = new Vector3(-0.15, 0.34, 0.26);
const PISTOL_AT = new Vector3(-0.03, 0.27, 0.46);
type Gun3P = 'rifle' | 'pistol' | 'revolver' | 'shotgun' | 'crossbow' | 'rocket' | 'hook';
const isGun3P = (h: HeldItem): h is Gun3P =>
  h === 'rifle' || h === 'pistol' || h === 'revolver' || h === 'shotgun' || h === 'crossbow' || h === 'rocket' || h === 'hook';
const GUN_POSE: Record<Gun3P, { at: Vector3; r: [number, number, number]; l: [number, number, number]; kick: number; pitch: number }> = {
  rifle: { at: RIFLE_AT, r: [0, -0.035, 0.07], l: [0, 0.0, -0.2], kick: 0.04, pitch: 0.08 },
  shotgun: { at: RIFLE_AT, r: [0, -0.035, 0.08], l: [0, 0.01, -0.25], kick: 0.06, pitch: 0.14 },
  crossbow: { at: RIFLE_AT, r: [0, -0.035, 0.04], l: [0, 0.0, -0.22], kick: 0.02, pitch: 0.05 },
  rocket: { at: ROCKET_AT, r: [0, -0.03, 0.0], l: [0, -0.02, -0.3], kick: 0.07, pitch: 0.12 },
  pistol: { at: PISTOL_AT, r: [0, -0.035, 0.015], l: [0.03, -0.05, 0.03], kick: 0.05, pitch: 0.25 },
  revolver: { at: PISTOL_AT, r: [0, -0.035, 0.02], l: [0.03, -0.05, 0.025], kick: 0.06, pitch: 0.3 },
  hook: { at: PISTOL_AT, r: [0, -0.035, 0.02], l: [0.03, -0.05, 0.035], kick: 0.04, pitch: 0.18 },
};
/** Fishing rod: butt in both hands in front of the belly, the rod up and out over the water. */
const ROD_AT = new Vector3(-0.08, -0.12, 0.3);
const ROD_LEN = 1.9;
const ROD_TILT = 0.75; // from straight ahead, upward (rad)
const smooth = (x: number) => x * x * (3 - 2 * x);
const KICK_TIME = 0.45;
/** Shared by every third-person gun and grenade (vertex colours carry the parts' colours). */
let gunMat: MeshStandardMaterial | null = null;
const gunMaterial = () => {
  if (!gunMat) {
    gunMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 });
    gunMat.userData.shared = true;
  }
  return gunMat;
};

let cachedRodGeo: BufferGeometry | null = null;
function sharedRodGeo(): BufferGeometry {
  if (cachedRodGeo) return cachedRodGeo;
  const g = new Group();
  const gripGeo = new CylinderGeometry(0.022, 0.024, 0.34, 6).translate(0, 0.17, 0);
  const gripMat = new MeshStandardMaterial({ color: 0x9a6b3e, roughness: 0.9 });
  const blankGeo = new CylinderGeometry(0.005, 0.014, ROD_LEN - 0.34, 5).translate(0, 0.34 + (ROD_LEN - 0.34) / 2, 0);
  const blankMat = new MeshStandardMaterial({ color: 0x23262b, roughness: 0.5, metalness: 0.3 });
  g.add(new Mesh(gripGeo, gripMat), new Mesh(blankGeo, blankMat));
  const baked = bakeMeshes(g, gunMaterial())!;
  gripGeo.dispose(); gripMat.dispose();
  blankGeo.dispose(); blankMat.dispose();
  cachedRodGeo = baked.geometry;
  cachedRodGeo.userData.shared = true;
  return cachedRodGeo;
}

/**
 * A person (see human.ts) animated procedurally: walk / run cycle from the speed, jump and fall poses, arms on the
 * gun by IK (both hands on the rifle, shotgun, crossbow, launcher, hook or pistol), a punch, an overhand grenade
 * throw, recoil, a fall when killed. The group sits at the capsule centre and is oriented by the player's gravity
 * frame; the body turns with yaw.
 */
export class PlayerModel {
  readonly group = new Group();
  private readonly rig: HumanRig;
  private readonly body = new Group();
  private readonly guns: Partial<Record<Gun3P, Object3D>> = {};
  private readonly teamColor: number;
  private grenade: Mesh | null = null;
  private rod: Group | null = null;
  /** Tip of the rod (the line hangs from it). */
  readonly rodTip = new Object3D();
  private glint: Sprite | null = null;
  private phase = Math.random() * 6;
  /** Smoothed planar speed and air state (poses blend instead of snapping). */
  private speed = 0;
  private air = 0;
  private vUp = 0;
  private recoil = 0;
  private punchT = 0;
  private throwT = 0;
  /** Kick timer, s (counts down from KICK_TIME). */
  private kickT = 0;
  private flash = 0;
  private dying = false;
  private dieT = 0;
  private breath = Math.random() * 6;
  private shadows = true;
  private lodSkip = Math.random() < 0.5 ? 0 : 1;
  private lodAccumDt = 0;
  /** What the character holds: arm pose + gun model. */
  held: HeldItem = 'rifle';

  constructor(_assets: GameAssets | null, color: number, held: HeldItem = 'rifle', grime = 0, outfit: Outfit = 'soldier') {
    this.teamColor = color;
    this.rig = buildHuman(outfit, color, grime);
    this.body.position.y = FEET;
    this.body.add(this.rig.root);
    this.group.add(this.body);
    this.rodTip.position.set(0, ROD_LEN, 0);
    this.setHeld(held);
  }

  private ensureGrenade(): Mesh {
    if (this.grenade) return this.grenade;
    const m = new Mesh(sharedGrenadeGeo(), gunMaterial());
    m.castShadow = this.shadows;
    m.receiveShadow = true;
    m.position.set(0, -0.09, 0.03);
    m.visible = false;
    this.rig.hand[RIGHT].add(m);
    this.grenade = m;
    return m;
  }

  private ensureRod(): Group {
    if (this.rod) return this.rod;
    const rod = new Group();
    const mesh = new Mesh(sharedRodGeo(), gunMaterial());
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = true;
    rod.add(mesh, this.rodTip);
    rod.position.copy(ROD_AT);
    rod.rotation.x = Math.PI / 2 - ROD_TILT;
    rod.visible = false;
    this.rig.chest.add(rod);
    this.rod = rod;
    return rod;
  }

  /** Lazily build and bake a third-person gun mesh (one draw call per gun, only built when equipped). */
  private ensureGun(id: Gun3P): Object3D {
    let g = this.guns[id];
    if (g) return g;
    const built = id === 'rifle' ? rifleModel()
      : id === 'pistol' ? pistolModel()
      : id === 'revolver' ? revolverModel()
      : id === 'shotgun' ? shotgunModel()
      : id === 'crossbow' ? crossbowModel(this.teamColor)
      : id === 'rocket' ? launcherModel()
      : hookGunModel(this.teamColor);
    g = built.root;
    g.rotation.y = Math.PI;
    g.position.copy(GUN_POSE[id].at);
    this.rig.chest.add(g);
    const baked = bakeMeshes(g, gunMaterial());
    if (baked) baked.castShadow = this.shadows;
    if (id === 'pistol') {
      const glint = new Sprite(new SpriteMaterial({
        map: glintTexture(), color: new Color(2.2, 1.9, 1.5), blending: AdditiveBlending,
        depthWrite: false, transparent: true, toneMapped: false,
      }));
      glint.position.copy(built.muzzle).add(new Vector3(0, 0, -0.03));
      glint.visible = false;
      g.add(glint);
      this.glint = glint;
    }
    g.visible = false;
    this.guns[id] = g;
    return g;
  }

  /** Switch the gun model and the arm pose. */
  setHeld(held: HeldItem) {
    if (isGun3P(held)) this.ensureGun(held);
    for (const [k, g] of Object.entries(this.guns)) if (g) g.visible = k === held;
    if (held === 'grenade') this.ensureGrenade().visible = true;
    else if (this.grenade) this.grenade.visible = false;
    if (held === 'rod') this.ensureRod().visible = true;
    else if (this.rod) this.rod.visible = false;
    if (held !== this.held) { this.punchT = 0; this.throwT = 0; }
    this.held = held;
  }

  /** Barrel glint 0..1 (0 = hidden): a raised gun about to fire. */
  setGlint(k: number) {
    if (!this.glint) return;
    this.glint.visible = k > 0.01 && this.held === 'pistol';
    this.glint.scale.setScalar(0.12 + k * 0.32);
    (this.glint.material as SpriteMaterial).opacity = Math.min(1, k * 1.4);
  }

  /** The grenade leaves the hand (the swing plays on). */
  release() {
    if (this.grenade) this.grenade.visible = false;
  }

  /** Attachment points, metres: head (origin at the top of the neck, face +Z), chest, handL / handR (wrist). */
  bone(name: 'head' | 'torso' | 'chest' | 'handL' | 'handR' | string): Object3D {
    const r = this.rig;
    if (name === 'head') return r.head;
    if (name === 'handL') return r.hand[LEFT];
    if (name === 'handR') return r.hand[RIGHT];
    return r.chest;
  }

  setPose(pos: Vector3, frame: Quaternion, yaw: number) {
    this.group.position.copy(pos);
    this.group.quaternion.copy(frame);
    this.body.quaternion.setFromAxisAngle(AY, yaw + Math.PI);
  }

  /** A front kick with the right leg (V). */
  kick() {
    this.kickT = KICK_TIME;
  }

  /** Brief white flash (took damage). */
  hit() {
    this.flash = 1;
  }

  /** Falls over backwards; `revive()` stands it up again. */
  die() {
    if (this.dying) return;
    this.dying = true;
    this.dieT = 0;
  }

  revive() {
    if (!this.dying) return;
    this.dying = false;
    this.rig.fall.rotation.set(0, 0, 0);
    this.rig.fall.position.set(0, 0, 0);
  }

  /** Distance LOD (see CHAR_LOD): 0 = hidden, 1 = mid (throttled, no arm IK), 2 = full detail. */
  private lod(): 0 | 1 | 2 {
    const dSq = this.group.position.distanceToSquared(CHAR_LOD.eye);
    this.body.visible = dSq < CHAR_LOD.far * CHAR_LOD.far;
    const sh = dSq < CHAR_LOD.shadow * CHAR_LOD.shadow;
    if (sh !== this.shadows) {
      this.shadows = sh;
      this.body.traverse((o) => { if ((o as Mesh).isMesh) o.castShadow = sh; });
    }
    if (!this.body.visible) return 0;
    return dSq < CHAR_LOD.mid * CHAR_LOD.mid ? 2 : 1;
  }

  update(dt: number, s: ModelState | null) {
    const r = this.rig;
    const detail = this.lod();
    if (detail === 0) {
      // far away: keep the timers going, skip the pose
      if (this.dying) this.dieT += dt;
      return;
    }
    if (detail === 1 && !this.dying && !s?.fired) {
      this.lodAccumDt += dt;
      if (++this.lodSkip < 3) return;
      dt = this.lodAccumDt;
      this.lodAccumDt = 0;
      this.lodSkip = 0;
    } else if (this.lodAccumDt > 0) {
      dt += this.lodAccumDt;
      this.lodAccumDt = 0;
      this.lodSkip = 0;
    }
    if (s && !this.dying) {
      this.speed += (s.speed - this.speed) * Math.min(1, dt * 10);
      this.air += ((s.grounded ? 0 : 1) - this.air) * Math.min(1, dt * 12);
      this.vUp = s.vUp;
      if (s.fired) {
        if (this.held === 'fists') this.punchT = 0.32;
        else if (this.held === 'grenade') this.throwT = 0.5;
        else this.recoil = 1;
      }
    }
    this.recoil = Math.max(0, this.recoil - dt * 9);
    this.punchT = Math.max(0, this.punchT - dt);
    this.throwT = Math.max(0, this.throwT - dt);
    this.kickT = Math.max(0, this.kickT - dt);
    this.breath += dt;

    // --- legs and body: gait cycle (one cycle = two steps, ~1.5 m walking, longer strides running)
    const v = this.speed;
    const run = smooth(Math.min(1, Math.max(0, (v - 3.5) / 3)));
    const move = Math.min(1, v / 1.2) * (1 - this.air);
    const stride = 1.45 + run * 1.1;
    this.phase += (v / stride) * Math.PI * 2 * dt;
    const ph = this.phase;
    const swing = (0.42 + run * 0.35) * move;
    for (const i of [LEFT, RIGHT]) {
      const p = ph + (i === LEFT ? 0 : Math.PI);
      const fwd = Math.sin(p); // +1: this leg forward
      // knee bends while the leg swings through (moving forward) and a little on landing
      const lift = Math.max(0, Math.cos(p)) * (0.75 + run * 0.7) * move + 0.08 * move;
      let th = -fwd * swing - run * 0.12 * move;
      let kn = lift;
      // airborne: tuck going up, legs loose coming down
      const up = this.vUp > 1 ? 1 : 0;
      th = th * (1 - this.air) + this.air * (up ? (i === LEFT ? -0.75 : -0.25) : (i === LEFT ? -0.35 : 0.15));
      kn = kn * (1 - this.air) + this.air * (up ? (i === LEFT ? 1.1 : 0.6) : 0.35);
      r.thigh[i].rotation.set(th, 0, (i === LEFT ? 1 : -1) * 0.03);
      r.shin[i].rotation.x = kn;
      r.foot[i].rotation.x = -(th + kn) * 0.6 * move + this.air * 0.25;
    }
    // kick: the right knee comes up (chamber), the leg snaps out straight, then back down; the body leans back
    let lean = 0;
    if (this.kickT > 0) {
      const e = 1 - this.kickT / KICK_TIME; // 0 → 1
      const chamber = smooth(Math.min(1, e / 0.3));
      const snap = e < 0.3 ? 0 : e < 0.5 ? smooth((e - 0.3) / 0.2) : 1 - smooth((e - 0.5) / 0.5);
      const out = e < 0.5 ? chamber : 1 - smooth((e - 0.5) / 0.5);
      r.thigh[RIGHT].rotation.x = -1.35 * out - 0.2 * snap;
      r.shin[RIGHT].rotation.x = 1.5 * out * (1 - snap) + 0.05;
      r.foot[RIGHT].rotation.x = -0.3 * snap;
      r.thigh[LEFT].rotation.x = 0.12 * out;
      r.shin[LEFT].rotation.x = 0.2 * out;
      lean = 0.22 * out;
    }
    // pelvis: bob (lowest when the feet pass each other), sway, run crouch
    const bob = (Math.abs(Math.cos(ph)) - 0.6) * (0.035 + run * 0.03) * move;
    r.pelvis.position.y = 0.975 + bob - run * 0.04 * move + Math.sin(this.breath * 1.7) * 0.003;
    r.pelvis.rotation.set(0, Math.sin(ph) * 0.12 * move, Math.sin(ph) * 0.03 * move);
    // chest: counter-twist, lean into a run, breathing
    const aim = isGun3P(this.held);
    r.chest.rotation.set(0.06 + run * 0.2 * move + Math.sin(this.breath * 1.7) * 0.012 - lean, -Math.sin(ph) * (aim ? 0.04 : 0.16) * move, 0);
    r.head.rotation.x = -r.chest.rotation.x * 0.7;

    // --- arms
    const [uL, uR] = r.upper, [fL, fR] = r.fore;
    // free swing (opposite to the legs), elbows bent more when running
    const armSwing = (0.35 + run * 0.6) * move;
    const freeArm = (i: number) => {
      const p = ph + (i === LEFT ? Math.PI : 0);
      const side = i === LEFT ? 1 : -1;
      const flail = this.air * (this.vUp > 1 ? 0.5 : 0.9);
      r.upper[i].rotation.set(-Math.sin(p) * armSwing - this.air * 0.2, 0, side * (0.08 + flail));
      r.fore[i].rotation.set(-(0.15 + run * 1.1 * move + Math.max(0, Math.sin(p)) * 0.25 * move), 0, 0);
    };
    freeArm(LEFT);
    freeArm(RIGHT);
    const gunPose = (id: Gun3P) => {
      const p = GUN_POSE[id];
      const g = this.ensureGun(id);
      // recoil: the gun kicks back and up, the hands follow
      g.position.copy(p.at).add(_p.set(0, this.recoil * 0.015, -this.recoil * p.kick));
      g.rotation.set(-this.recoil * p.pitch, Math.PI, 0);
      _gq.copy(g.quaternion);
      // right hand on the grip, left on the handguard / cupping the right
      _t.set(...p.r).applyQuaternion(_gq).add(g.position);
      solveArm(uR, fR, _t, POLE_R);
      _t2.set(...p.l).applyQuaternion(_gq).add(g.position);
      solveArm(uL, fL, _t2, POLE_L);
    };
    if (detail === 1) {
      if (isGun3P(this.held)) {
        for (const i of [LEFT, RIGHT]) {
          r.upper[i].rotation.set(-0.95, 0, (i === LEFT ? 1 : -1) * 0.12);
          r.fore[i].rotation.set(-0.65, 0, 0);
        }
      }
    } else if (isGun3P(this.held)) gunPose(this.held);
    else if (this.held === 'fists' && this.punchT > 0) {
      // a straight right: out fast, back slower; the left stays up in guard
      const k = this.punchT > 0.22 ? (0.32 - this.punchT) / 0.1 : this.punchT / 0.22;
      solveArm(uR, fR, _t.set(-0.13, 0.33, 0.12).lerp(_p.set(-0.04, 0.36, 0.62), smooth(k)), POLE_R);
      solveArm(uL, fL, _t2.set(0.11, 0.36, 0.2), POLE_L, 0.8);
      r.chest.rotation.y -= 0.25 * k;
    } else if (this.held === 'grenade') {
      // wound up: right hand back over the shoulder, left arm out toward the target; the throw swings it over
      const k = this.throwT > 0 ? smooth(Math.min(1, (0.5 - this.throwT) / 0.25)) : 0;
      _t.set(-0.26, 0.5, -0.14).lerp(_p.set(-0.08, 0.32, 0.55), k);
      solveArm(uR, fR, _t, POLE_R);
      solveArm(uL, fL, _t2.set(0.2, 0.32, 0.42).lerp(_p.set(0.22, 0.05, 0.05), k), POLE_L);
      r.chest.rotation.y += 0.35 - 0.7 * k;
    } else if (this.held === 'rod') {
      // both hands on the grip, right one lower; a slow bob of the rod tip
      const rod = this.ensureRod();
      rod.rotation.x = Math.PI / 2 - ROD_TILT + Math.sin(this.breath * 1.3) * 0.03;
      _gq.copy(rod.quaternion);
      solveArm(uR, fR, _t.set(0, 0.05, 0).applyQuaternion(_gq).add(rod.position), POLE_R);
      solveArm(uL, fL, _t2.set(0, 0.3, 0).applyQuaternion(_gq).add(rod.position), POLE_L);
    } else if (this.held === 'none') {
      // standing at ease: arms hang a bit forward, hands loosely together in front
      if (move < 0.2) {
        solveArm(uR, fR, _t.set(-0.06, -0.08, 0.17), POLE_R, 0.85);
        solveArm(uL, fL, _t2.set(0.06, -0.08, 0.17), POLE_L, 0.85);
      }
    }
    // the hands follow the forearms; on a gun they turn palm-in
    for (const i of [LEFT, RIGHT]) r.hand[i].rotation.set(0, aim ? (i === LEFT ? 0.6 : -1.2) : 0, 0);

    // --- death: falls backwards about the heels, knees give way first
    if (this.dying) {
      this.dieT += dt;
      const k = Math.min(1, this.dieT / 0.75);
      const fallK = k * k;
      r.fall.rotation.x = -Math.PI / 2 * fallK;
      r.fall.position.set(0, 0.13 * fallK, -0.1 * fallK);
      for (const i of [LEFT, RIGHT]) {
        r.thigh[i].rotation.x = -0.5 * Math.sin(k * Math.PI);
        r.shin[i].rotation.x = 0.9 * Math.sin(k * Math.PI);
        r.upper[i].rotation.set(-0.3 - 1.6 * fallK, 0, (i === LEFT ? 1 : -1) * (0.2 + 0.9 * fallK));
        r.fore[i].rotation.set(-0.3, 0, 0);
      }
    }

    this.flash = Math.max(0, this.flash - dt * 6);
    for (const m of r.materials) m.emissive.setScalar(this.flash * 0.7);
  }
}
