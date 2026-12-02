import type { Rng } from '../math';
import { Builder, Frame } from './core';
import { BLOCK, bench, busStop, cone, crates, fountain, pipe, SW } from './props';
import { abyssRect, pondRect } from './tilesTypes';

/** Grass, trees, a path with benches; `pond`: a small pond with a jetty in one corner. */
export function tilePark(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, team: string, kind: 'park' | 'pond') {
  const P = pondRect(kind, cx, cz);
  const grass = 0x5b8f48;
  // grass around the sunken pond (4 slabs leave a hole), pond bottom + water surface + stone rim
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW, P.z0, grass, 'grass');
  b.span(f, cx - BLOCK, 0, P.z1, cx + BLOCK, SW, cz + BLOCK, grass, 'grass');
  b.span(f, cx - BLOCK, 0, P.z0, P.x0, SW, P.z1, grass, 'grass');
  b.span(f, P.x1, 0, P.z0, cx + BLOCK, SW, P.z1, grass, 'grass');
  const px = (P.x0 + P.x1) / 2, pz = (P.z0 + P.z1) / 2, phx = (P.x1 - P.x0) / 2, phz = (P.z1 - P.z0) / 2;
  b.span(f, P.x0, -1, P.z0, P.x1, -0.9, P.z1, 0x5a4a38, 'dirt');
  // Water sits strictly inside the 0.30 m stone rim so it never Z-fights with the outer rim faces.
  b.span(f, P.x0 + 0.3, -0.26, P.z0 + 0.3, P.x1 - 0.3, -0.25, P.z1 - 0.3, 0x3f9fb0, 'water', false);
  for (const s of [-1, 1]) {
    b.block(f, px, -0.9, pz + s * (phz - 0.15), phx, 0.55, 0.15, 0xb5b3aa, 'stone');
    b.block(f, px + s * (phx - 0.15), -0.9, pz, 0.15, 0.55, phz - 0.3, 0xb5b3aa, 'stone');
  }
  b.data.ponds.push({ team, pos: f.p(px, -0.25, pz), up: f.up(), quat: f.rot(0), half: [phx, phz] });
  // wooden jetty for fishing
  b.span(f, P.x0 - 0.2, -0.15, pz - 0.8, P.x0 + 2.6, 0.05, pz + 0.8, 0x8a6240, 'wood');
  // path, benches, trees and bushes
  b.span(f, cx - BLOCK, SW, cz - 9.4, cx + BLOCK, SW + 0.03, cz - 7.6, 0xcac6ba, 'paving', false);
  for (const x of [-6, 0, 6]) bench(b, f, cx + x, cz - 10.4, 0);
  const blocked = (x: number, z: number) =>
    (x > P.x0 - 1.8 && x < P.x1 + 1.8 && z > P.z0 - 1.8 && z < P.z1 + 1.8) // pond + jetty
    || z < cz - 6.8 // path & benches strip
    || (kind === 'pond' && x > cx + 4.2 && z > cz + 6.5); // boathouse & crates
  const placed: [number, number][] = [];
  for (let i = 0, target = kind === 'park' ? 10 : 6; i < target; i++) {
    for (let tries = 0; tries < 24; tries++) {
      const x = cx + rng.range(-9.6, 9.6), z = cz + rng.range(-6.6, 9.6);
      if (blocked(x, z) || placed.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < 2.6)) continue;
      placed.push([x, z]);
      b.tree(f, x, SW, z, rng.range(0.7, 1.3), rng.chance(0.55) ? 'tree' : 'bush');
      break;
    }
  }
  if (kind === 'pond') {
    // a boat house with crates clearly in front of it
    b.span(f, cx + 6, SW, cz + 9, cx + 11, SW + 2.6, cz + 11.5, 0x8a6240, 'wood');
    crates(b, f, rng, cx + 7.2, SW, cz + 6.5);
  }
}

/** Fountain square with fishable water basin, trees, benches and a kiosk. */
export function tilePlaza(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, team: string) {
  fountain(b, f, cx, cz, team, 3.6);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    bench(b, f, cx + Math.cos(a) * 6.5, cz + Math.sin(a) * 6.5, -a - Math.PI / 2);
    b.tree(f, cx + Math.cos(a) * 9, SW, cz + Math.sin(a) * 9, rng.range(0.8, 1.1), 'tree');
  }
  // kiosk you can walk into
  const k = f.sub(cx + 8, SW, cz, -Math.PI / 2);
  b.span(k, -1.7, 0, -1.2, 1.7, 2.6, -1.0, 0xe6e2d8, 'plaster');
  for (const s of [-1, 1]) b.span(k, s * 1.6 - 0.1, 0, -1.0, s * 1.6 + 0.1, 2.6, 1.2, 0xe6e2d8, 'plaster');
  b.span(k, -1.8, 2.6, -1.4, 1.8, 2.8, 1.5, 0x3a78b8, 'paint');
  b.span(k, -1.5, 0, 0.6, 1.5, 1.0, 0.9, 0x5c5f63, 'metal');
  if (rng.chance(0.6)) busStop(b, f, cx + rng.pick([-4, 4]), cz - BLOCK + 0.9, Math.PI);
}

/** Green moss river/pond covering most of the block, crossed by a grand pedestrian arched bridge (fishable). */
export function tileGreenPond(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, team: string) {
  const P = pondRect('greenpond', cx, cz);
  const moss = 0x488244;
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW, P.z0, moss, 'grass');
  b.span(f, cx - BLOCK, 0, P.z1, cx + BLOCK, SW, cz + BLOCK, moss, 'grass');
  b.span(f, cx - BLOCK, 0, P.z0, P.x0, SW, P.z1, moss, 'grass');
  b.span(f, P.x1, 0, P.z0, cx + BLOCK, SW, P.z1, moss, 'grass');
  const px = (P.x0 + P.x1) / 2, pz = (P.z0 + P.z1) / 2, phx = (P.x1 - P.x0) / 2, phz = (P.z1 - P.z0) / 2;
  b.span(f, P.x0, -1.05, P.z0, P.x1, -0.95, P.z1, 0x3d4a34, 'dirt');
  b.span(f, P.x0 + 0.3, -0.24, P.z0 + 0.3, P.x1 - 0.3, -0.22, P.z1 - 0.3, 0x388854, 'water', false); // green water
  for (const s of [-1, 1]) {
    b.block(f, px, -0.95, pz + s * (phz - 0.15), phx, 0.58, 0.15, 0x8a8b84, 'stone');
    b.block(f, px + s * (phx - 0.15), -0.95, pz, 0.15, 0.58, phz - 0.3, 0x8a8b84, 'stone');
  }
  b.data.ponds.push({ team, pos: f.p(px, -0.22, pz), up: f.up(), quat: f.rot(0), half: [phx, phz] });
  // Big arched timber & stone pedestrian bridge spanning east-west across the pond
  const bw = 1.65;
  b.hull(f, [[cx - 10.6, SW, cz - bw], [cx - 10.6, SW, cz + bw], [cx - 5.2, SW, cz - bw], [cx - 5.2, SW, cz + bw],
    [cx - 5.2, SW + 2.2, cz - bw], [cx - 5.2, SW + 2.2, cz + bw]], 0x7c5938, 'wood');
  b.hull(f, [[cx + 10.6, SW, cz - bw], [cx + 10.6, SW, cz + bw], [cx + 5.2, SW, cz - bw], [cx + 5.2, SW, cz + bw],
    [cx + 5.2, SW + 2.2, cz - bw], [cx + 5.2, SW + 2.2, cz + bw]], 0x7c5938, 'wood');
  b.span(f, cx - 5.2, SW + 1.85, cz - bw, cx + 5.2, SW + 2.2, cz + bw, 0x8d6742, 'wood');
  for (const sx of [-4.2, 4.2]) for (const sz of [-1.25, 1.25]) b.span(f, cx + sx - 0.35, -0.95, cz + sz - 0.28, cx + sx + 0.35, SW + 1.9, cz + sz + 0.28, 0x7e796d, 'stone');
  for (const sz of [-bw + 0.08, bw - 0.08]) {
    b.span(f, cx - 5.2, SW + 2.2, cz + sz - 0.06, cx + 5.2, SW + 3.05, cz + sz + 0.06, 0x2f3236, 'metal', false);
    for (const pxPost of [-5.1, -2.5, 0, 2.5, 5.1]) {
      b.block(f, cx + pxPost, SW + 2.2, cz + sz, 0.08, 0.55, 0.08, 0x5c422a, 'wood');
      if (pxPost === 0) b.box(f, cx, SW + 3.35, cz + sz, 0.14, 0.16, 0.14, 0xffe4a0, 'glow', false);
    }
  }
  // lily pads & lakeside fishing jetty
  b.span(f, px - 1.5, -0.15, P.z0 - 0.2, px + 1.5, 0.05, P.z0 + 2.5, 0x8a6240, 'wood');
  const pads: [number, number][] = [];
  const padBlocked = (lx: number, lz: number) =>
    Math.abs(lz) < 2.2 // bridge piers & shadow corridor
    || (Math.abs(lx) < 2.1 && lz < -6.3) // lakeside wooden jetty
    || pads.some(([ox, oz]) => Math.abs(lx - ox) < 0.96 && Math.abs(lz - oz) < 0.96);
  for (let k = 0; k < 6; k++) {
    let lx = rng.range(-6.5, 6.5);
    let lz = rng.range(-6.5, 6.5);
    // Keep lily pads clear of bridge piers, jetty, and each other without extra RNG draws
    for (let step = 0; step < 16 && padBlocked(lx, lz); step++) {
      lx = ((lx + 6.5 + 1.75) % 13) - 6.5;
      lz = ((lz + 6.5 + 2.35) % 13) - 6.5;
    }
    if (padBlocked(lx, lz)) continue;
    pads.push([lx, lz]);
    b.box(f, px + lx, -0.18, pz + lz, 0.45, 0.02, 0.45, 0x45924a, 'grass', false);
  }
  for (const sx of [-10.3, 10.3]) for (const sz of [-10.3, 10.3]) b.tree(f, cx + sx, SW, cz + sz, rng.range(0.75, 1.05), 'tree');
  bench(b, f, cx - 5.5, cz - 10.5, 0);
  bench(b, f, cx + 5.5, cz + 10.5, Math.PI);
}

/** Crooked abyss pit punched directly through the island into outer void, ringed with hazards & broken walkways. */
export function tileAbyss(b: Builder, f: Frame, rng: Rng, cx: number, cz: number) {
  const A = abyssRect('abyss', cx, cz);
  // surrounding broken asphalt + sidewalk apron around the void pit
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW, A.z0, 0x77736d, 'asphalt');
  b.span(f, cx - BLOCK, 0, A.z1, cx + BLOCK, SW, cz + BLOCK, 0x77736d, 'asphalt');
  b.span(f, cx - BLOCK, 0, A.z0, A.x0, SW, A.z1, 0x77736d, 'asphalt');
  b.span(f, A.x1, 0, A.z0, cx + BLOCK, SW, A.z1, 0x77736d, 'asphalt');
  // crooked overhanging jagged shelves sticking over the pit opening so the hole looks organic/crooked
  const ledges: [number, number, number, number, number][] = [
    [A.x0, A.x0 + 3.4, A.z0, A.z0 + 5.2, -0.25],
    [A.x1 - 3.6, A.x1, A.z0 + 2.2, A.z1 - 2.0, -0.35],
    [A.x0 + 2.6, A.x1 - 4.0, A.z1 - 3.3, A.z1, -0.2],
  ];
  for (const [x0, x1, z0, z1, drop] of ledges) {
    b.span(f, x0, drop - 1.4, z0, x1, SW + drop, z1, 0x827d73, 'concrete');
    pipe(b, f, [x0 + 0.5, SW + drop - 0.3, (z0 + z1) / 2], [x1 + 1.1, SW + drop - 0.2, (z0 + z1) / 2], 0.05, 0x453b34, false);
  }
  // crooked narrow steel-and-plank catwalk cutting diagonally from (-9.2, 2.5) to (2.5, -9.2)
  const plank = f.sub(cx - 2.6, SW, cz - 2.6, -Math.PI * 0.25);
  b.span(plank, -0.95, -0.05, -7.8, 0.95, 0.14, 7.8, 0x8d633c, 'wood');
  for (const sx of [-0.88, 0.88]) b.box(plank, sx, 0.57, 0, 0.04, 0.43, 7.6, 0x3a3d40, 'metal', false);
  // warning beacons & cones
  for (const [dx, dz] of [[-9.4, -9.2], [9.4, -9.2], [-9.4, 9.2], [9.4, 9.2]]) {
    cone(b, f, cx + dx, cz + dz, SW);
    b.box(f, cx + dx * 0.9, SW + 0.7, cz + dz * 0.9, 0.16, 0.16, 0.16, 0xff7e26, 'glow', false);
  }
  crates(b, f, rng, cx + 9.6, SW, cz + 8.6);
}

/** Void pit crossed overhead by a tall rectangular gantry bridge carried on two massive parallel iron pipes. */
export function tilePipes(b: Builder, f: Frame, _rng: Rng, cx: number, cz: number) {
  const A = abyssRect('pipes', cx, cz);
  // Industrial concrete collars framing the square chasm pit
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW + 0.04, A.z0, 0x918c82, 'concrete');
  b.span(f, cx - BLOCK, 0, A.z1, cx + BLOCK, SW + 0.04, cz + BLOCK, 0x918c82, 'concrete');
  b.span(f, cx - BLOCK, 0, A.z0, A.x0, SW + 0.04, A.z1, 0x918c82, 'concrete');
  b.span(f, A.x1, 0, A.z0, cx + BLOCK, SW + 0.04, A.z1, 0x918c82, 'concrete');
  for (const sz of [-1, 1]) {
    const zb = sz < 0 ? A.z0 : A.z1;
    b.span(f, A.x0 - 0.18, SW, zb - 0.18, A.x1 + 0.18, SW + 0.35, zb + 0.18, 0xd8a832, 'paint');
  }
  for (const sx of [-1, 1]) {
    const xb = sx < 0 ? A.x0 : A.x1;
    b.span(f, xb - 0.18, SW, A.z0 + 0.18, xb + 0.18, SW + 0.35, A.z1 - 0.18, 0xd8a832, 'paint');
  }
  // Approach ramps & tall towers at z = ±9.6 rising up to bridge height y = 4.8 m
  const topY = SW + 4.8;
  for (const sz of [-1, 1]) {
    const rz0 = cz + sz * 11.4, rz1 = cz + sz * 6.8;
    b.hull(f, [[cx - 2.1, SW, rz0], [cx + 2.1, SW, rz0], [cx - 2.1, SW, rz1], [cx + 2.1, SW, rz1],
      [cx - 2.1, topY, rz1], [cx + 2.1, topY, rz1]], 0x62676e, 'metal');
    for (const sx of [-1.8, 1.8]) b.span(f, cx + sx - 0.25, SW, cz + sz * 7.2 - 0.25, cx + sx + 0.25, topY + 0.2, cz + sz * 7.2 + 0.25, 0x45494e, 'metal');
  }
  // Two giant parallel iron pipes spanning across the abyss void + rectangular steel catwalk deck between/atop them
  for (const sx of [-1.45, 1.45]) {
    pipe(b, f, [cx + sx, topY - 0.72, cz - 7.8], [cx + sx, topY - 0.72, cz + 7.8], 0.78, 0x5d646b, true);
    pipe(b, f, [cx + sx, topY - 0.72, cz - 7.8], [cx + sx, topY - 0.72, cz - 7.3], 0.92, 0x3b4046, true);
    pipe(b, f, [cx + sx, topY - 0.72, cz + 7.3], [cx + sx, topY - 0.72, cz + 7.8], 0.92, 0x3b4046, true);
  }
  b.span(f, cx - 2.25, topY - 0.16, cz - 7.4, cx + 2.25, topY + 0.08, cz + 7.4, 0x3c4147, 'metal');
  for (const sx of [-2.18, 2.18]) {
    b.span(f, cx + sx - 0.05, topY + 0.08, cz - 7.4, cx + sx + 0.05, topY + 1.0, cz + 7.4, 0xd8a832, 'paint', false);
  }
}

/** Industrial pipeline depot with storage tanks, elevated pipe runs, valves and catwalks. */
export function tilePipeline(b: Builder, f: Frame, rng: Rng, cx: number, cz: number) {
  b.span(f, cx - BLOCK + 0.2, SW, cz - BLOCK + 0.2, cx + BLOCK - 0.2, SW + 0.06, cz + BLOCK - 0.2, 0x8e897f, 'concrete', false);
  // two chunky cylindrical-ish industrial tanks
  for (const [tx, col] of [[-5.5, 0xd9d4c8], [0.5, 0xb8c2c8]]) {
    b.block(f, cx + tx, SW, cz - 4.5, 2.3, 2.2, 2.3, col, 'metal');
    b.box(f, cx + tx, SW + 4.55, cz - 4.5, 1.9, 0.22, 1.9, 0x5c6268, 'metal');
  }
  // crisscrossing iron, yellow gas & blue coolant pipelines
  for (const [zOff, rad, col, h] of [[-0.5, 0.48, 0x6c757d, 1.2], [2.4, 0.42, 0xd8a634, 2.5], [5.4, 0.52, 0x3b6e8c, 1.35]]) {
    pipe(b, f, [cx - 10.5, SW + h, cz + zOff], [cx + 10.5, SW + h, cz + zOff], rad, col, true);
    for (const pxS of [-7, 0, 7]) b.block(f, cx + pxS, SW, cz + zOff, 0.2, (h - rad) / 2, 0.2, 0x3a3d40, 'metal');
  }
  // overhead manifold crossover bridge
  b.span(f, cx - 2.2, SW + 3.4, cz - 4.5, cx + 2.2, SW + 3.65, cz + 8.5, 0x45494e, 'metal');
  b.hull(f, [[cx - 2.2, SW, cz + 8.5], [cx + 2.2, SW, cz + 8.5], [cx - 2.2, SW, cz + 11.2], [cx + 2.2, SW, cz + 11.2],
    [cx - 2.2, SW + 3.65, cz + 8.5], [cx + 2.2, SW + 3.65, cz + 8.5]], 0x62676e, 'metal');
  crates(b, f, rng, cx + 7.2, SW, cz - 6.5);
  crates(b, f, rng, cx - 7.5, SW, cz + 7.5);
  b.crate(f, cx - 6.5, SW, cz - 8.8, 0.45, 0.15, 0x9b764e);
}
