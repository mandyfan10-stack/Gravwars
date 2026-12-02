import {
  BufferGeometry, Color, CylinderGeometry, Group, LatheGeometry, Material, Mesh, MeshStandardMaterial, Object3D, Quaternion,
  SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { TeamId } from '../../shared/teams';
import { bakeMeshes } from './bake';

/**
 * A plain modern human, procedurally built and rigged, real proportions (1.8 m): no textures, smooth shapes, muted
 * real-world colours. The rig is a tree of Object3D "bones" (pelvis → spine → chest → neck/head, shoulders → upper
 * arm → forearm → hand, hips → thigh → shin → foot); limbs hang along -Y in the rest pose, the body faces +Z and its
 * origin is between the feet on the floor. Team outfits: firefighter (red), office (blue), gardener (green),
 * worker (yellow); NPCs use gang, bum, suit (and soldier remains as a fallback).
 */
export type TeamOutfit = 'firefighter' | 'office' | 'gardener' | 'worker';
export type Outfit = TeamOutfit | 'soldier' | 'gang' | 'bum' | 'suit';

export function teamOutfit(team: TeamId): TeamOutfit {
  return team === 'red' ? 'firefighter'
    : team === 'blue' ? 'office'
    : team === 'green' ? 'gardener'
    : 'worker';
}

/** Rest-pose measurements, metres. */
export const BODY = {
  pelvisY: 0.975,
  spine: 0.14,
  shoulderX: 0.2,
  shoulderY: 0.31,
  upperArm: 0.28,
  foreArm: 0.26,
  hipX: 0.095,
  hipY: -0.02,
  thigh: 0.44,
  shin: 0.43,
  neckY: 0.4,
};

const SKIN = [0xe2b799, 0xcf9c78, 0xb07a58, 0x8c5c40, 0xf0cdb0, 0x6e4632];
const HAIR = [0x2a211b, 0x4a3727, 0x1b1714, 0x6b4c32, 0x9a8670];

// --- shared geometry (one copy for every character)
const geoCache = new Map<string, BufferGeometry>();
function cached(key: string, make: () => BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    g.userData.shared = true;
    geoCache.set(key, g);
  }
  return g;
}
/** Surface of revolution from [radius, y] points listed bottom to top. */
function lathe(key: string, pts: [number, number][], seg = 14, sx = 1, sz = 1) {
  return cached(key, () => {
    const g = new LatheGeometry(pts.map(([r, y]) => new Vector2(r, y)), seg);
    g.scale(sx, 1, sz);
    g.computeVertexNormals();
    return g;
  });
}
/** A limb segment hanging from its joint (y = 0) down to -len, tapering from r0 to r1, rounded ends. */
function limb(key: string, len: number, r0: number, r1: number, sz = 1) {
  const m = (r0 + r1) / 2;
  return lathe(key, [
    [0, -len - r1 * 0.7], [r1 * 0.72, -len - r1 * 0.45], [r1, -len], [m * 1.04, -len * 0.55], [r0 * 1.02, -len * 0.18],
    [r0, 0], [r0 * 0.72, r0 * 0.5], [0, r0 * 0.75],
  ], 12, 1, sz);
}
const sphere = (key: string, sx: number, sy: number, sz: number, w = 16, h = 12, thetaLen = Math.PI) =>
  cached(key, () => new SphereGeometry(1, w, h, 0, Math.PI * 2, 0, thetaLen).scale(sx, sy, sz));
const rbox = (key: string, x: number, y: number, z: number, r: number) => cached(key, () => new RoundedBoxGeometry(x, y, z, 2, r));

export interface HumanRig {
  root: Group;
  /** Falls over when dying (rotates about the feet). */
  fall: Group;
  pelvis: Object3D;
  chest: Object3D;
  head: Object3D;
  upper: [Object3D, Object3D];
  fore: [Object3D, Object3D];
  hand: [Object3D, Object3D];
  thigh: [Object3D, Object3D];
  shin: [Object3D, Object3D];
  foot: [Object3D, Object3D];
  materials: MeshStandardMaterial[];
}

/** Index 0 = left, 1 = right; the character faces +Z, so its left is +X. */
const SIDES = [1, -1] as const;

export function buildHuman(outfit: Outfit, color: number, grime = 0, seed = Math.random()): HumanRig {
  const rand = (() => { let s = Math.floor(seed * 2 ** 31) || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const materials: MeshStandardMaterial[] = [];
  const mat = (c: number | Color, roughness = 0.85, metalness = 0) => {
    const col = new Color(c);
    if (grime > 0) {
      // worn and dirty: duller, browner, darker
      const l = col.r * 0.3 + col.g * 0.59 + col.b * 0.11;
      col.lerp(new Color(l, l, l), 0.4 * grime).multiply(new Color(1 - 0.18 * grime, 1 - 0.24 * grime, 1 - 0.34 * grime));
    }
    const m = new MeshStandardMaterial({ color: col, roughness, metalness });
    materials.push(m);
    return m;
  };
  const skin = mat(SKIN[Math.floor(rand() * SKIN.length)], 0.62);
  const hairC = HAIR[Math.floor(rand() * HAIR.length)];
  const hair = mat(hairC, 0.9);
  const dark = mat(0x16181a, 0.5);
  const team = new Color(color);

  // per outfit: [jacket, upperSleeve, foreSleeve, trousers, shoes, hands, eye]
  let jacket: Material, upperMat: Material, foreMat: Material, trousers: Material, shoes: Material, hands: Material, eyeMat: Material = dark;
  if (outfit === 'firefighter') {
    jacket = mat(0xc62424, 0.78);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x25282e, 0.88);
    shoes = mat(0x16171a, 0.65);
    hands = mat(0x1c1e22, 0.75);
  } else if (outfit === 'office') {
    jacket = mat(0xf0f2f6, 0.72);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x161d2e, 0.78);
    shoes = mat(0x101216, 0.35);
    hands = skin;
    eyeMat = mat(0x2878ff, 0.25);
  } else if (outfit === 'gardener') {
    jacket = mat(0x5fa858, 0.88);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x287c3a, 0.86);
    shoes = mat(0x1c4a26, 0.55);
    hands = mat(0x2b753a, 0.82);
  } else if (outfit === 'worker') {
    jacket = mat(0xf0efe8, 0.85);
    upperMat = skin; foreMat = skin;
    trousers = mat(0x8c6d1f, 0.9);
    shoes = mat(0x3d2a1a, 0.78);
    hands = mat(0xe0b52c, 0.82);
  } else if (outfit === 'soldier') {
    jacket = mat(team.clone().multiplyScalar(0.72), 0.8);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x3a3d40, 0.9);
    shoes = mat(0x2b241c, 0.7);
    hands = mat(0x232527, 0.75); // gloves
  } else if (outfit === 'gang') {
    jacket = mat(color, 0.95);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x2c3a52, 0.92); // jeans
    shoes = mat(0xd9d6cf, 0.7); // white sneakers
    hands = skin;
  } else if (outfit === 'bum') {
    jacket = mat(color, 1);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(0x4a4a46, 1);
    shoes = mat(0x35281c, 0.9);
    hands = skin;
  } else {
    jacket = mat(color, 0.6);
    upperMat = jacket; foreMat = jacket;
    trousers = mat(color, 0.6);
    shoes = mat(0x111214, 0.35);
    hands = skin;
  }

  const add = (parent: Object3D, geo: BufferGeometry, m: Material, x = 0, y = 0, z = 0) => {
    const mesh = new Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const bone = (parent: Object3D, x: number, y: number, z: number) => {
    const o = new Object3D();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };

  const root = new Group();
  const fall = new Group();
  root.add(fall);
  const pelvis = bone(fall, 0, BODY.pelvisY, 0);
  // hips and seat (trousers), belt
  add(pelvis, lathe('hips', [[0, -0.11], [0.13, -0.1], [0.162, -0.04], [0.158, 0.04], [0.15, 0.12], [0, 0.13]], 14, 1, 0.68), trousers);
  if (outfit !== 'worker') {
    add(pelvis, cached('belt', () => new CylinderGeometry(0.153, 0.156, 0.04, 14, 1, true).scale(1, 1, 0.7)), outfit === 'suit' || outfit === 'office' ? dark : mat(0x2a2522, 0.6), 0, 0.09, 0);
  }

  const chest = bone(pelvis, 0, BODY.spine, 0);
  // torso: waist → ribcage → shoulders, flattened front to back
  add(chest, lathe('torso', [[0, -0.05], [0.148, -0.05], [0.152, 0.02], [0.165, 0.12], [0.185, 0.24], [0.19, 0.3], [0.165, 0.35], [0.1, 0.385], [0, 0.39]], 16, 1, 0.64), jacket);

  // shared palette accents for the 4 team outfits (created only for the active outfit)
  const hiVis = outfit === 'firefighter' ? mat(0xe8d44d, 0.52) : null;
  const tankRed = outfit === 'firefighter' ? mat(0xdc2626, 0.45) : null;
  const tieBlue = outfit === 'office' ? mat(0x225ce6, 0.55) : null;
  const gdApron = outfit === 'gardener' ? mat(0x1e5c2c, 0.9) : null;

  if (outfit === 'firefighter') {
    const silver = mat(0xd4dce4, 0.42);
    const strap = mat(0x1c1e22, 0.8);
    const metal = mat(0x9aa4ae, 0.4);
    // lower turnout coat skirt & reflective trim on pelvis
    add(pelvis, lathe('ff_skirt', [[0.188, -0.14], [0.175, -0.04], [0.165, 0.07], [0.156, 0.13]], 14, 1, 0.71), jacket);
    add(pelvis, cached('ff_skirt_stripe', () => new CylinderGeometry(0.182, 0.186, 0.032, 14, 1, true).scale(1, 1, 0.71)), hiVis!, 0, -0.09, 0);
    // high turnout collar & front storm flap
    add(chest, cached('ff_collar', () => new CylinderGeometry(0.082, 0.098, 0.07, 12, 1, true)), jacket, 0, 0.385, -0.005);
    add(chest, rbox('ff_placket', 0.042, 0.33, 0.016, 0.005), strap, 0, 0.165, 0.118);
    for (const z of [0.114, -0.106]) {
      add(chest, rbox('ff_chest_hv', 0.31, 0.042, 0.018, 0.004), hiVis!, 0, 0.06, z);
      add(chest, rbox('ff_chest_ag', 0.312, 0.014, 0.02, 0.003), silver, 0, 0.06, z);
    }
    // SCBA harness straps + red oxygen tank + valve + hose on back
    for (const s of SIDES) {
      add(chest, rbox('ff_strap_f', 0.036, 0.27, 0.018, 0.005), strap, s * 0.092, 0.21, 0.115);
      add(chest, rbox('ff_strap_top', 0.038, 0.022, 0.20, 0.006), strap, s * 0.092, 0.355, 0.0);
    }
    add(chest, cached('ff_tank', () => new CylinderGeometry(0.068, 0.068, 0.29, 12)), tankRed!, 0, 0.17, -0.175);
    add(chest, sphere('ff_tank_cap', 0.068, 0.055, 0.068, 12, 8), tankRed!, 0, 0.315, -0.175);
    add(chest, sphere('ff_tank_cap', 0.068, 0.055, 0.068, 12, 8), tankRed!, 0, 0.025, -0.175);
    for (const y of [0.24, 0.09]) add(chest, cached('ff_tank_band', () => new CylinderGeometry(0.071, 0.071, 0.022, 12)), strap, 0, y, -0.175);
    add(chest, cached('ff_valve', () => new CylinderGeometry(0.018, 0.022, 0.055, 8)), metal, 0, 0.385, -0.175);
    add(chest, cached('ff_wheel', () => new TorusGeometry(0.024, 0.006, 6, 10).rotateX(Math.PI / 2)), strap, 0, 0.415, -0.175);
    add(chest, cached('ff_hose_top', () => new CylinderGeometry(0.014, 0.014, 0.20, 8).rotateX(Math.PI / 2)), strap, -0.075, 0.37, -0.08).rotation.y = 0.28;
    add(chest, cached('ff_hose_front', () => new CylinderGeometry(0.014, 0.014, 0.16, 8)), strap, -0.092, 0.28, 0.08).rotation.x = 0.45;
  } else if (outfit === 'office') {
    const docLight = mat(0x66a8ff, 0.65);
    const docWhite = mat(0xf5f7fa, 0.72);
    const caseDark = mat(0x1d2332, 0.55);
    const chrome = mat(0xb8c2cc, 0.35);
    const strap = mat(0x161b28, 0.8);
    // white shirt collar + bright blue tie + blue ID badge on lanyard
    add(chest, cached('of_collar', () => new CylinderGeometry(0.062, 0.072, 0.04, 12, 1, true)), jacket, 0, 0.39, 0.005);
    add(chest, rbox('of_knot', 0.036, 0.032, 0.022, 0.008), tieBlue!, 0, 0.355, 0.112);
    add(chest, rbox('of_tie', 0.042, 0.24, 0.014, 0.004), tieBlue!, 0, 0.22, 0.122);
    add(chest, cached('of_tip', () => new CylinderGeometry(0.024, 0.003, 0.045, 4).rotateY(Math.PI / 4).scale(1, 1, 0.35)), tieBlue!, 0, 0.085, 0.118);
    add(chest, rbox('of_lan', 0.012, 0.13, 0.008, 0.002), tieBlue!, 0.075, 0.29, 0.118).rotation.z = -0.15;
    add(chest, rbox('of_badge', 0.056, 0.072, 0.01, 0.003), tieBlue!, 0.085, 0.20, 0.122);
    add(chest, rbox('of_badgeW', 0.042, 0.048, 0.012, 0.002), docWhite, 0.085, 0.195, 0.124);
    add(pelvis, rbox('of_buckle', 0.044, 0.036, 0.016, 0.004), chrome, 0, 0.09, 0.11);
    // briefcase carrying straps + dark briefcase on back with protruding blue documents
    for (const s of SIDES) {
      add(chest, rbox('of_strap_f', 0.026, 0.28, 0.014, 0.004), strap, s * 0.095, 0.20, 0.113);
      add(chest, rbox('of_strap_t', 0.028, 0.018, 0.20, 0.005), strap, s * 0.095, 0.352, 0.0);
    }
    add(chest, rbox('of_case', 0.31, 0.23, 0.088, 0.014), caseDark, 0, 0.145, -0.165);
    add(chest, cached('of_handle', () => new TorusGeometry(0.042, 0.009, 6, 10, Math.PI)), chrome, 0, 0.26, -0.165);
    for (const s of SIDES) add(chest, rbox('of_clasp', 0.028, 0.024, 0.012, 0.003), chrome, s * 0.085, 0.215, -0.211);
    const doc1 = add(chest, rbox('of_doc1', 0.11, 0.17, 0.012, 0.002), tieBlue!, -0.075, 0.325, -0.155);
    doc1.rotation.set(-0.08, 0, 0.22);
    const doc2 = add(chest, rbox('of_doc2', 0.11, 0.19, 0.012, 0.002), docLight, 0.0, 0.345, -0.165);
    doc2.rotation.set(-0.12, 0, -0.04);
    const doc3 = add(chest, rbox('of_doc3', 0.09, 0.16, 0.008, 0.002), docWhite, 0.068, 0.32, -0.158);
    doc3.rotation.set(-0.05, 0, -0.24);
    const doc4 = add(chest, rbox('of_doc4', 0.10, 0.16, 0.012, 0.002), tieBlue!, 0.10, 0.31, -0.172);
    doc4.rotation.set(-0.14, 0, -0.32);
  } else if (outfit === 'gardener') {
    const overall = trousers;
    const packGreen = mat(0x246633, 0.88);
    const brass = mat(0xd8b24a, 0.4);
    const wood = mat(0x9a6e42, 0.85);
    const steel = mat(0x9aa4ae, 0.45);
    // overalls bib, straps, brass buttons, front pocket
    add(chest, rbox('gd_bib', 0.22, 0.25, 0.028, 0.01), overall, 0, 0.13, 0.112);
    add(chest, rbox('gd_bpkt', 0.12, 0.08, 0.018, 0.005), gdApron!, 0, 0.16, 0.128);
    for (const s of SIDES) {
      add(chest, rbox('gd_strap_f', 0.036, 0.16, 0.016, 0.004), overall, s * 0.082, 0.28, 0.112);
      add(chest, rbox('gd_strap_t', 0.038, 0.02, 0.21, 0.005), overall, s * 0.082, 0.355, 0.0);
      add(chest, rbox('gd_strap_b', 0.036, 0.26, 0.016, 0.004), overall, s * 0.082, 0.22, -0.106);
      add(chest, sphere('gd_btn', 0.011, 0.011, 0.008, 8, 6), brass, s * 0.082, 0.24, 0.128);
    }
    // gardener apron with pocket & pruner handles on pelvis
    add(pelvis, rbox('gd_apron', 0.28, 0.22, 0.032, 0.01), gdApron!, 0, -0.02, 0.108);
    add(pelvis, rbox('gd_apkt', 0.18, 0.10, 0.022, 0.006), overall, 0, -0.03, 0.124);
    add(pelvis, rbox('gd_pruner', 0.018, 0.09, 0.012, 0.003), brass, 0.055, 0.02, 0.128).rotation.z = -0.25;
    // green backpack with protruding trowel & hand rake
    add(chest, rbox('gd_pack', 0.25, 0.28, 0.115, 0.025), packGreen, 0, 0.155, -0.175);
    add(chest, rbox('gd_flap', 0.255, 0.06, 0.12, 0.015), gdApron!, 0, 0.27, -0.178);
    add(chest, rbox('gd_pkt', 0.18, 0.10, 0.035, 0.01), gdApron!, 0, 0.08, -0.235);
    add(chest, cached('gd_h1', () => new CylinderGeometry(0.013, 0.015, 0.30, 6)), wood, -0.11, 0.37, -0.175).rotation.z = -0.38;
    add(chest, rbox('gd_trowel', 0.06, 0.08, 0.015, 0.005), steel, -0.165, 0.50, -0.175).rotation.z = -0.38;
    add(chest, cached('gd_h2', () => new CylinderGeometry(0.012, 0.014, 0.28, 6)), wood, 0.105, 0.365, -0.175).rotation.z = 0.40;
    add(chest, rbox('gd_rake_bar', 0.10, 0.02, 0.018, 0.004), steel, 0.16, 0.48, -0.175).rotation.z = 0.40;
    for (const dx of [-0.035, 0, 0.035]) {
      add(chest, rbox('gd_tine', 0.011, 0.046, 0.011, 0.002), steel, 0.16 + dx, 0.505, -0.175).rotation.z = 0.40;
    }
  } else if (outfit === 'worker') {
    const vestYellow = mat(0xf5c828, 0.72);
    const reflectGrey = mat(0xd8dde2, 0.45);
    const slingMat = mat(0x7c6136, 0.88);
    const bagCanvas = mat(0x9e7d38, 0.88);
    const paperWhite = mat(0xf4f4f0, 0.75);
    const folderYellow = mat(0xe8b622, 0.65);
    const toolSteel = mat(0x9ea6b0, 0.4);
    const toolWood = mat(0x7a4e2a, 0.85);
    // tank top open neckline
    add(chest, rbox('wk_neck_cut', 0.105, 0.065, 0.026, 0.01), skin, 0, 0.365, 0.102);
    // cross-body drape / sling over left shoulder with satchel, documents and tools
    add(chest, rbox('wk_strapF', 0.072, 0.43, 0.024, 0.008), slingMat, 0.01, 0.17, 0.118).rotation.z = -0.58;
    add(chest, rbox('wk_strapB', 0.072, 0.43, 0.024, 0.008), slingMat, 0.01, 0.17, -0.116).rotation.z = -0.58;
    add(chest, rbox('wk_drape', 0.13, 0.055, 0.25, 0.016), bagCanvas, 0.125, 0.355, -0.01).rotation.z = -0.22;
    add(chest, rbox('wk_bag', 0.18, 0.22, 0.09, 0.018), bagCanvas, -0.08, 0.13, -0.16).rotation.z = 0.12;
    add(chest, cached('wk_tube', () => new CylinderGeometry(0.024, 0.024, 0.27, 10)), paperWhite, -0.13, 0.30, -0.165).rotation.z = 0.30;
    add(chest, rbox('wk_doc', 0.095, 0.145, 0.014, 0.003), folderYellow, -0.04, 0.295, -0.165).rotation.z = 0.08;
    add(chest, cached('wk_ham_h', () => new CylinderGeometry(0.012, 0.013, 0.22, 6)), toolWood, 0.055, 0.305, -0.16).rotation.z = -0.34;
    add(chest, rbox('wk_ham_head', 0.075, 0.03, 0.028, 0.005), toolSteel, 0.09, 0.395, -0.16).rotation.z = -0.34;
    add(chest, rbox('wk_wrench', 0.024, 0.17, 0.012, 0.003), toolSteel, 0.115, 0.37, 0.065).rotation.z = -0.35;
    // yellow safety vest tied around the waist on pelvis
    add(pelvis, cached('wk_vest_wrap', () => new CylinderGeometry(0.176, 0.186, 0.11, 16).scale(1, 1, 0.72)), vestYellow, 0, 0.055, 0);
    add(pelvis, cached('wk_vest_ref', () => new CylinderGeometry(0.183, 0.187, 0.026, 16, 1, true).scale(1, 1, 0.72)), reflectGrey, 0, 0.055, 0);
    add(pelvis, lathe('wk_vest_hang', [[0.205, -0.20], [0.198, -0.09], [0.188, 0.01], [0.176, 0.06]], 14, 1, 0.73), vestYellow, 0, 0, -0.015);
    add(pelvis, rbox('wk_knot', 0.075, 0.06, 0.055, 0.02), vestYellow, 0, 0.05, 0.132);
    add(pelvis, rbox('wk_tieL', 0.042, 0.14, 0.028, 0.01), vestYellow, 0.04, -0.03, 0.132).rotation.z = 0.28;
    add(pelvis, rbox('wk_tieR', 0.042, 0.14, 0.028, 0.01), vestYellow, -0.04, -0.03, 0.132).rotation.z = -0.28;
  } else if (outfit === 'soldier') {
    // plate carrier: front and back plates with pouches, team patch
    const vest = mat(0x4a4b42, 0.85);
    add(chest, rbox('plate', 0.28, 0.3, 0.05, 0.015), vest, 0, 0.17, 0.11);
    add(chest, rbox('plateB', 0.28, 0.3, 0.05, 0.015), vest, 0, 0.18, -0.105);
    for (const x of [-0.085, 0, 0.085]) add(chest, rbox('pouch', 0.07, 0.09, 0.04, 0.01), vest, x, 0.07, 0.15);
    add(chest, rbox('patch', 0.09, 0.05, 0.01, 0.004), mat(team.clone().multiplyScalar(1.15), 0.6), 0.06, 0.26, 0.137);
  } else if (outfit === 'gang') {
    // hood lying on the shoulders, front pocket, drawstrings
    add(chest, cached('hood', () => new TorusGeometry(0.11, 0.045, 8, 16).scale(1, 0.75, 1).rotateX(Math.PI / 2 - 0.35)), jacket, 0, 0.36, -0.03);
    add(chest, rbox('pocket', 0.2, 0.09, 0.02, 0.01), jacket, 0, 0.03, 0.105);
    for (const x of [-0.03, 0.03]) add(chest, cached('string', () => new CylinderGeometry(0.004, 0.004, 0.12, 4)), mat(0xe8e4dc, 0.8), x, 0.28, 0.12);
  } else if (outfit === 'bum') {
    // long coat skirt down to the knees, collar turned up
    add(pelvis, lathe('coat', [[0.235, -0.5], [0.215, -0.3], [0.19, -0.1], [0.172, 0.05], [0.16, 0.14]], 14, 1, 0.72), jacket);
    add(chest, cached('collar', () => new CylinderGeometry(0.085, 0.11, 0.08, 12, 1, true)), jacket, 0, 0.39, -0.01);
  } else {
    // shirt front, tie, lapels
    add(chest, cached('shirt', () => new CylinderGeometry(0.0, 0.07, 0.2, 3, 1).rotateZ(Math.PI).scale(1, 1, 0.2)), mat(0xeeeeea, 0.6), 0, 0.29, 0.112);
    add(chest, rbox('tie', 0.03, 0.2, 0.012, 0.004), mat(0x5c1f24, 0.5), 0, 0.24, 0.118);
    add(chest, cached('collarS', () => new CylinderGeometry(0.06, 0.065, 0.035, 12, 1, true)), mat(0xeeeeea, 0.6), 0, 0.395, 0);
  }

  // neck and head
  add(chest, cached('neck', () => new CylinderGeometry(0.05, 0.056, 0.1, 10)), skin, 0, BODY.neckY, 0.005);
  const head = bone(chest, 0, BODY.neckY + 0.03, 0.01);
  add(head, sphere('skull', 0.087, 0.112, 0.1), skin, 0, 0.12, 0);
  add(head, sphere('jaw', 0.074, 0.06, 0.082), skin, 0, 0.055, 0.018);
  add(head, cached('nose', () => new CylinderGeometry(0.004, 0.014, 0.04, 4).rotateX(-0.25)), skin, 0, 0.105, 0.098);
  const eyeGeo = outfit === 'office' ? sphere('eye_blue', 0.014, 0.011, 0.008, 8, 6) : sphere('eye', 0.011, 0.008, 0.006, 8, 6);
  for (const s of SIDES) {
    add(head, sphere('ear', 0.012, 0.026, 0.018, 8, 6), skin, s * 0.086, 0.11, -0.005);
    add(head, eyeGeo, eyeMat, s * 0.032, 0.128, 0.091);
    add(head, rbox('brow', 0.03, 0.007, 0.008, 0.003), hair, s * 0.033, 0.145, 0.093);
  }
  if (outfit === 'firefighter') {
    const visor = mat(0x24303c, 0.35);
    const liner = mat(0x1f2228, 0.9);
    add(head, sphere('hair', 0.093, 0.121, 0.106, 16, 8, Math.PI / 2 + 0.25), liner, 0, 0.124, -0.008);
    add(head, sphere('ff_dome', 0.11, 0.118, 0.122, 16, 8, Math.PI / 2), tankRed!, 0, 0.132, -0.005);
    add(head, rbox('ff_crest', 0.032, 0.048, 0.19, 0.012), tankRed!, 0, 0.238, -0.015);
    add(head, rbox('ff_brimF', 0.175, 0.016, 0.075, 0.006), tankRed!, 0, 0.138, 0.102).rotation.x = 0.15;
    add(head, rbox('ff_brimB', 0.19, 0.018, 0.13, 0.007), tankRed!, 0, 0.118, -0.108).rotation.x = -0.42;
    add(head, rbox('ff_shield', 0.056, 0.062, 0.018, 0.006), hiVis!, 0, 0.185, 0.112).rotation.x = -0.2;
    add(head, rbox('ff_visor', 0.15, 0.036, 0.025, 0.008), visor, 0, 0.135, 0.11);
  } else if (outfit === 'gardener') {
    const hatGreen = mat(0x2f8e42, 0.85);
    const hatBand = mat(0x194c24, 0.85);
    add(head, sphere('hair', 0.093, 0.121, 0.106, 16, 8, Math.PI / 2 + 0.25), hair, 0, 0.124, -0.008);
    add(head, cached('gd_hat_crown', () => new CylinderGeometry(0.095, 0.108, 0.105, 16)), hatGreen, 0, 0.215, -0.005);
    add(head, cached('gd_hat_band', () => new CylinderGeometry(0.107, 0.11, 0.024, 16, 1, true)), hatBand, 0, 0.175, -0.005);
    add(head, cached('gd_hat_brim', () => new CylinderGeometry(0.106, 0.178, 0.048, 18, 1, true)), hatGreen, 0, 0.155, -0.005);
    add(head, cached('gd_hat_rim', () => new TorusGeometry(0.172, 0.008, 6, 18).rotateX(Math.PI / 2)), hatBand, 0, 0.132, -0.005);
  } else if (outfit === 'worker') {
    const helmetYellow = mat(0xf8ca24, 0.48);
    add(head, sphere('hair', 0.093, 0.121, 0.106, 16, 8, Math.PI / 2 + 0.25), hair, 0, 0.124, -0.008);
    add(head, sphere('wk_helm', 0.106, 0.104, 0.116, 16, 8, Math.PI / 2), helmetYellow, 0, 0.135, -0.005);
    add(head, rbox('wk_ridge', 0.038, 0.028, 0.17, 0.01), helmetYellow, 0, 0.232, -0.005);
    add(head, cached('wk_rim', () => new CylinderGeometry(0.112, 0.116, 0.016, 16).scale(1, 1, 1.1)), helmetYellow, 0, 0.136, -0.005);
    add(head, rbox('wk_bill', 0.16, 0.014, 0.068, 0.006), helmetYellow, 0, 0.136, 0.115).rotation.x = 0.12;
  } else if (outfit === 'soldier') {
    // ballistic helmet with a team band
    add(head, sphere('helmet', 0.106, 0.105, 0.118, 16, 8, Math.PI / 2), mat(0x3d4038, 0.7), 0, 0.13, -0.005);
    add(head, cached('band', () => new CylinderGeometry(0.107, 0.109, 0.022, 16, 1, true).scale(1, 1, 1.11)), mat(team, 0.6), 0, 0.142, -0.005);
  } else if (outfit === 'bum') {
    add(head, sphere('beanie', 0.095, 0.118, 0.106, 14, 8, Math.PI / 2 + 0.2), mat(0x5a3f33, 1), 0, 0.14, -0.005);
    add(head, sphere('beard', 0.078, 0.06, 0.08, 12, 8), mat(0x5a5048, 1), 0, 0.045, 0.024);
  } else {
    // short hair (office, gang, suit)
    add(head, sphere('hair', 0.093, 0.121, 0.106, 16, 8, Math.PI / 2 + 0.25), hair, 0, 0.124, -0.008);
  }

  // arms
  const upper: Object3D[] = [], fore: Object3D[] = [], hand: Object3D[] = [];
  for (const s of SIDES) {
    const u = bone(chest, s * BODY.shoulderX, BODY.shoulderY, 0);
    add(u, sphere('deltoid', 0.062, 0.06, 0.06), upperMat, 0, -0.01, 0);
    add(u, limb('upperArm', BODY.upperArm, 0.054, 0.043), upperMat);
    const f = bone(u, 0, -BODY.upperArm, 0);
    add(f, limb('foreArm', BODY.foreArm, 0.043, 0.034), foreMat);
    if (outfit === 'firefighter') {
      add(f, cached('ff_cuff', () => new CylinderGeometry(0.04, 0.038, 0.032, 10, 1, true)), hiVis!, 0, -0.21, 0);
    } else if (outfit === 'office') {
      add(f, cached('of_cuff', () => new CylinderGeometry(0.041, 0.037, 0.048, 10, 1, true)), tieBlue!, 0, -0.225, 0);
    }
    // cuff of skin or glove at the wrist
    const h = bone(f, 0, -BODY.foreArm, 0);
    add(h, rbox('palm', 0.07, 0.085, 0.032, 0.012), hands, 0, -0.05, 0.004);
    add(h, rbox('fingers', 0.068, 0.05, 0.026, 0.011), hands, 0, -0.105, 0.012).rotation.x = 0.5;
    add(h, rbox('thumb', 0.022, 0.05, 0.022, 0.009), hands, s * -0.035, -0.045, 0.02).rotation.z = s * -0.4;
    upper.push(u); fore.push(f); hand.push(h);
  }

  // legs
  const thigh: Object3D[] = [], shin: Object3D[] = [], foot: Object3D[] = [];
  for (const s of SIDES) {
    const t = bone(pelvis, s * BODY.hipX, BODY.hipY, 0);
    add(t, limb('thigh', BODY.thigh, 0.085, 0.058, 0.95), trousers);
    const k = bone(t, 0, -BODY.thigh, 0);
    add(k, limb('shin', BODY.shin, 0.058, 0.043, 0.95), trousers);
    if (outfit === 'firefighter') {
      add(k, cached('ff_leg_stripe', () => new CylinderGeometry(0.051, 0.049, 0.032, 10, 1, true)), hiVis!, 0, -0.28, 0);
    } else if (outfit === 'gardener') {
      add(k, cached('gd_boot_top', () => new CylinderGeometry(0.055, 0.048, 0.24, 10)), shoes, 0, -0.31, 0);
    }
    const f = bone(k, 0, -BODY.shin, 0);
    add(f, rbox(outfit === 'gang' ? 'sneaker' : 'shoe', 0.1, 0.085, 0.27, 0.03), shoes, 0, -0.045, 0.05);
    if (outfit === 'gang') add(f, rbox('sole', 0.104, 0.025, 0.274, 0.01), mat(0xf2f0ea, 0.8), 0, -0.078, 0.05);
    else if (outfit === 'firefighter') add(f, rbox('ff_sole', 0.106, 0.022, 0.276, 0.008), hiVis!, 0, -0.078, 0.05);
    thigh.push(t); shin.push(k); foot.push(f);
  }

  // one draw call per bone: every part of a bone baked into one vertex-coloured mesh (~15 per person instead of ~85)
  const body = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  for (const b of [pelvis, chest, head, ...upper, ...fore, ...hand, ...thigh, ...shin, ...foot]) bakeMeshes(b, body, (m) => m.parent === b);
  for (const m of materials) m.dispose();
  materials.length = 0;
  materials.push(body);

  return {
    root, fall, pelvis, chest, head, materials,
    upper: upper as [Object3D, Object3D], fore: fore as [Object3D, Object3D], hand: hand as [Object3D, Object3D],
    thigh: thigh as [Object3D, Object3D], shin: shin as [Object3D, Object3D], foot: foot as [Object3D, Object3D],
  };
}

// --- two-bone IK for the arms (in the chest's space)
const _d = new Vector3();
const _n = new Vector3();
const _e = new Vector3();
const _v = new Vector3();
const _q = new Quaternion();
const _qi = new Quaternion();
const DOWN = new Vector3(0, -1, 0);

/**
 * Point the arm so the wrist reaches `target` (chest space), elbow bending toward `pole`; `w` blends from the
 * arm's current rotations (0) to the solved pose (1).
 */
export function solveArm(upper: Object3D, fore: Object3D, target: Vector3, pole: Vector3, w = 1) {
  const L1 = BODY.upperArm, L2 = BODY.foreArm;
  _d.subVectors(target, upper.position);
  const dist = Math.min(Math.max(_d.length(), 0.05), L1 + L2 - 1e-3);
  _d.normalize();
  // shoulder angle (law of cosines), bent toward the pole in the plane of (dir, pole)
  const a = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist))));
  _n.crossVectors(_d, pole);
  if (_n.lengthSq() < 1e-8) _n.set(1, 0, 0);
  _n.normalize();
  _e.copy(_d).applyAxisAngle(_n, a); // elbow direction
  _q.setFromUnitVectors(DOWN, _e);
  upper.quaternion.slerp(_q, w);
  // forearm: from the elbow to the (reachable) wrist point, in the upper arm's solved space
  _v.copy(_d).multiplyScalar(dist).addScaledVector(_e, -L1); // wrist - elbow, both relative to the shoulder
  _v.normalize().applyQuaternion(_qi.copy(_q).invert());
  _q.setFromUnitVectors(DOWN, _v);
  fore.quaternion.slerp(_q, w);
}
