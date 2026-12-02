import type { Rng } from '../math';
import { building, house } from './buildings';
import { Builder, Frame } from './core';
import {
  BLOCK, bench, cone, container, CONTAINER_COLORS, crates, FRAME_COLORS, GLASS_COLORS, pipe, ROOF_COLORS, STOREY, SW,
  WALL_COLORS, wire,
} from './props';
import { yawOf } from './tilesTypes';

/** Tall skyscraper: high-ceilinged glazed storeys (capped automatically under `maxH` including roof spire). */
export function tileTower(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, maxH?: number) {
  const spireReserve = 8.4; // roof equipment (1.6 m) + 6 m tower spire + curb/SW margin
  const storeyH = maxH ? 3.2 : STOREY * 2.5;
  const maxFloors = maxH ? Math.max(2, Math.floor((maxH - spireReserve) / storeyH)) : 7;
  const floors = maxH ? Math.min(3, maxFloors) : rng.int(5, 7);
  building(b, f, rng, {
    cx, cz, w: 18, d: 18, floors, storeyH, y0: SW, yaw: yawOf(rng), style: 'tower',
    frame: rng.pick([0x9aa3a8, 0xb8bcc2, 0x7d868c]), glass: rng.pick(GLASS_COLORS),
  });
  for (const s of [-1, 1]) b.tree(f, cx + s * 10.5, SW, cz - 10.5, rng.range(0.6, 0.8), 'bush');
}

/** Office block: 3–6 storeys (clamped if `maxH` is set), sometimes with a courtyard of crates behind it. */
export function tileOffice(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, maxH?: number) {
  const wide = rng.chance(0.5);
  const yaw = rng.chance(0.5) ? 0 : Math.PI;
  const maxFloors = maxH ? Math.max(2, Math.floor((maxH - 2.6) / STOREY)) : 6;
  const floors = Math.min(rng.int(3, 6), maxFloors);
  building(b, f, rng, {
    cx, cz: wide ? cz : cz - 3, w: 18, d: wide ? 18 : 12, floors, y0: SW, yaw, style: 'office',
    frame: rng.pick(FRAME_COLORS), glass: rng.pick(GLASS_COLORS),
  });
  if (!wide) {
    crates(b, f, rng, cx + rng.range(-6, 6), SW, cz + 7.5);
    for (const x of [-8, 8]) b.tree(f, cx + x, SW, cz + 8, rng.range(0.7, 1), 'tree');
  }
}

/** Two to four snug old-town houses with narrow courtyard passages and overhead wires. */
export function tileHouses(b: Builder, f: Frame, rng: Rng, cx: number, cz: number) {
  const spots: [number, number][] = [[-5.9, -5.9], [5.9, -5.9], [-5.9, 5.9], [5.9, 5.9]];
  const n = rng.int(2, 4);
  for (let k = 0; k < 4; k++) {
    const [x, z] = spots.splice(rng.int(0, spots.length - 1), 1)[0];
    if (k < n) {
      const yaw = z < 0 ? 0 : Math.PI;
      house(b, f, rng, cx + x, cz + z, 9.6, 9.6, yaw, SW, rng.pick(WALL_COLORS), rng.pick(ROOF_COLORS));
    } else {
      const sx = Math.sign(x), sz = Math.sign(z);
      b.block(f, cx + x, SW, cz + z, 5.2, 0.02, 5.2, 0x5b8f48, 'grass', false);
      b.tree(f, cx + x + sx * rng.range(1.0, 2.0), SW, cz + z + sz * rng.range(0.6, 1.8), rng.range(0.8, 1.15), 'tree');
      b.tree(f, cx + x - sx * rng.range(1.6, 2.6), SW, cz + z + sz * rng.range(1.6, 2.4), rng.range(0.5, 0.7), 'bush');
      bench(b, f, cx + x, cz + z + (z < 0 ? 4 : -4), z < 0 ? Math.PI : 0);
      if (rng.chance(0.6)) crates(b, f, rng, cx + x - sx * 2.5, SW, cz + z - sz * 1.5);
    }
  }
  wire(b, f, [cx - 4.5, SW + 6.4, cz - 3.0], [cx + 4.5, SW + 6.3, cz + 2.8], 0.55);
  wire(b, f, [cx - 3.8, SW + 6.7, cz + 3.2], [cx + 4.2, SW + 6.5, cz - 2.6], 0.45);
}

/** Narrow City-17-style cobblestone alleyway flanked by old masonry houses, overhead catwalk, wires & alley clutter. */
export function tileAlley(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, _maxH?: number) {
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW, cz + BLOCK, 0x76746e, 'stone');
  for (const [x, z] of [[-6.4, -6.4], [6.4, -6.4], [-6.4, 6.4], [6.4, 6.4]] as [number, number][]) {
    const yaw = z < 0 ? 0 : Math.PI;
    house(b, f, rng, cx + x, cz + z, 8.4, 8.4, yaw, SW, rng.pick(WALL_COLORS), rng.pick(ROOF_COLORS));
    // Wall-mounted AC condenser units overlooking the narrow center alley
    const ax = cx + Math.sign(x) * 2.02;
    b.block(f, ax, SW + 3.4, cz + z * 0.65, 0.16, 0.28, 0.36, 0xb8b4a8, 'metal', false);
  }
  // Overhead steel pedestrian catwalk spanning the narrow cross-alley
  const catY = SW + 4.65;
  b.span(f, cx - 2.15, catY, cz - 0.85, cx + 2.15, catY + 0.2, cz + 0.85, 0x3b3f44, 'metal');
  for (const sz of [-0.79, 0.79]) {
    b.span(f, cx - 2.15, catY + 0.2, cz + sz - 0.04, cx + 2.15, catY + 1.05, cz + sz + 0.04, 0x26292d, 'metal');
  }
  // Overhead crisscrossing power cables between opposite rooflines
  wire(b, f, [cx - 2.2, SW + 6.0, cz - 6.8], [cx + 2.2, SW + 6.1, cz - 3.6], 0.48);
  wire(b, f, [cx - 2.2, SW + 6.2, cz + 4.2], [cx + 2.2, SW + 5.9, cz + 7.2], 0.55);
  wire(b, f, [cx - 5.2, SW + 6.1, cz - 2.2], [cx - 2.6, SW + 6.2, cz + 2.2], 0.42);
  wire(b, f, [cx + 3.0, SW + 6.0, cz - 2.2], [cx + 6.2, SW + 6.1, cz + 2.2], 0.46);
  // Alley clutter tucked along the masonry walls (leaving >2.2 m clear center walkway)
  b.block(f, cx - 1.62, SW, cz - 5.2, 0.48, 0.52, 0.95, 0x3d4b42, 'metal'); // dumpster
  b.block(f, cx - 1.62, SW + 1.04, cz - 5.2, 0.50, 0.04, 0.98, 0x262a2d, 'metal', false); // lid
  b.crate(f, cx + 1.25, SW, cz + 4.6, 0.45, 0.08, 0x9b764e);
  b.crate(f, cx - 5.4, SW, cz + 1.25, 0.45, -0.1, 0x8a643d);
  b.block(f, cx + 1.55, SW, cz - 7.4, 0.5, 0.22, 0.65, 0x7c5a4a, 'stone', false); // rubble pile
}

/** Multi-storey car park: open decks, cars on every level, a ramp core up to the roof deck. */
export function tileParking(b: Builder, f: Frame, rng: Rng, cx: number, cz: number) {
  b.block(f, cx, 0, cz, BLOCK, SW / 2, BLOCK, 0x6e6b66, 'asphalt');
  building(b, f, rng, {
    cx, cz, w: 18, d: 18, floors: rng.int(2, 4), y0: SW, yaw: yawOf(rng), style: 'garage', frame: 0xb4aea2, glass: 0,
  });
  for (let k = 0; k < 4; k++) cone(b, f, cx + rng.range(-8.5, 8.5), cz + rng.pick([-10.5, 10.5]), SW);
  // ticket booth along the west edge, clear of the corner lamp at (-11.5, -11.5)
  const bx = cx - 10.3, bz = cz - 6.5;
  b.block(f, bx, SW, bz, 0.75, 0.525, 0.75, 0xe0d6c0, 'plaster');
  b.block(f, bx + 0.78, SW + 1.0, bz, 0.12, 0.04, 0.55, 0x3a3d40, 'metal', false);
  for (const sx of [-0.67, 0.67]) for (const sz of [-0.67, 0.67])
    b.block(f, bx + sx, SW + 1.05, bz + sz, 0.08, 0.48, 0.08, 0x2f3236, 'metal');
  b.block(f, bx, SW + 1.05, bz, 0.68, 0.48, 0.68, 0x6f9fb4, 'window');
  b.block(f, bx, SW + 2.01, bz, 0.75, 0.17, 0.75, 0xe0d6c0, 'plaster');
  b.block(f, bx, SW + 2.35, bz, 0.95, 0.08, 0.95, 0x3a3d40, 'metal', false);
}

/** Construction site: unfinished concrete skeleton, detailed solid crane (scaled under `maxH` if set), containers & materials. */
export function tileConstruction(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, maxH?: number) {
  b.block(f, cx, 0, cz, BLOCK - 0.5, SW / 2 + 0.01, BLOCK - 0.5, 0x8a7356, 'dirt');
  const storeyH = maxH ? 3.8 : STOREY * 2.5;
  const floors = maxH ? Math.min(3, Math.max(2, Math.floor((maxH - 2.0) / storeyH))) : rng.int(3, 4);
  building(b, f, rng, {
    cx: cx + 3, cz: cz - 3, w: 12, d: 12, floors, storeyH, y0: SW, yaw: 0, style: 'skeleton', frame: 0xb9b4a8, glass: 0,
  });
  // fence along the street sides with gaps, inset from the corner street lamps
  for (const s of [-1, 1]) for (const a of [-8.4, -4.6, 4.6, 8.4])
    b.block(f, cx + a, SW, cz + s * 11.3, 1.7, 1.1, 0.04, 0xd9b35a, 'paint');
  container(b, f, cx - 7, SW, cz - 1.5, 0, rng.pick(CONTAINER_COLORS));
  if (rng.chance(0.5)) container(b, f, cx - 7, SW + 2.6, cz - 1.5, 0, rng.pick(CONTAINER_COLORS));
  const px = cx + 4, pz = cz + 7;
  for (let k = 0; k < 3; k++) pipe(b, f, [px - 3, SW + 0.5 + (k === 2 ? 0.85 : 0), pz + (k - 1) - (k === 2 ? 1 : 0)],
    [px + 3, SW + 0.5 + (k === 2 ? 0.85 : 0), pz + (k - 1) - (k === 2 ? 1 : 0)], 0.48, 0x7d8a92);
  crates(b, f, rng, cx - 6.6, SW, cz - 7.1);
  crates(b, f, rng, cx - 1.8, SW, cz + 6.8);
  for (let k = 0; k < 5; k++) cone(b, f, cx + rng.range(-8.5, 8.5), cz + rng.pick([-10.2, 10.2]), SW);
  // sand heap
  b.hull(f, [[cx - 9, SW, cz + 9], [cx - 5, SW, cz + 9], [cx - 9, SW, cz + 5.5], [cx - 5, SW, cz + 5.5], [cx - 7, SW + 1.6, cz + 7.2]], 0xc9a86a, 'dirt');
  // detailed tower crane with full physics colliders
  const mx = cx - 8.6, mz = cz - 8.6;
  const cr = f.sub(mx, SW, mz, -Math.PI * 0.18);
  const topY = maxH ? Math.max(9.0, maxH - 5.5) : 34.5;
  const apexH = maxH ? 3.2 : 6.4;
  const hoistDrop = Math.min(12.2, topY - 4.2);
  b.block(cr, 0, 0, 0, 1.35, 0.45, 1.35, 0x5c5f63, 'concrete'); // ballast foundation
  for (const sx of [-0.46, 0.46]) for (const sz of [-0.46, 0.46]) {
    b.block(cr, sx, 0.9, sz, 0.14, (topY - 0.9) / 2, 0.14, 0xe0b020, 'metal'); // 4 main mast chords
  }
  for (let y = 3.0; y < topY - 1; y += 3.2) {
    b.box(cr, 0, y, 0, 0.58, 0.12, 0.58, 0xd4a418, 'metal', true); // stiffening collars
  }
  // turntable + operator cab + warning beacon
  b.block(cr, 0, topY, 0, 0.72, 0.45, 0.72, 0x3b3f44, 'metal');
  b.block(cr, 0.85, topY + 0.25, 0.75, 0.55, 0.95, 0.58, 0xe0b020, 'metal');
  b.box(cr, 1.28, topY + 1.15, 0.75, 0.18, 0.65, 0.45, 0x8db6c4, 'window', true);
  // A-frame apex pinnacle
  b.hull(cr, [[-0.55, topY + 0.9, -0.55], [0.55, topY + 0.9, -0.55], [-0.55, topY + 0.9, 0.55], [0.55, topY + 0.9, 0.55], [0, topY + apexH, 0]], 0xe0b020, 'metal', true);
  b.box(cr, 0, topY + apexH + 0.25, 0, 0.16, 0.2, 0.16, 0xff3b2f, 'glow', false);
  // main jib (+x) + counter-jib (-x) + counterweights
  b.box(cr, 8.6, topY + 1.35, 0, 9.6, 0.42, 0.56, 0xe0b020, 'metal', true);
  b.box(cr, 8.6, topY + 1.82, 0, 9.5, 0.05, 0.58, 0x45494e, 'metal', true); // solid walkable catwalk top
  b.box(cr, -3.4, topY + 1.25, 0, 3.2, 0.36, 0.52, 0xe0b020, 'metal', true);
  b.block(cr, -5.1, topY + 0.95, 0, 1.25, 0.78, 0.75, 0x70747a, 'concrete'); // concrete counterweight blocks
  b.block(cr, -3.5, topY + 0.95, 0, 0.55, 0.72, 0.72, 0x82868c, 'concrete');
  // diagonal stay pipes from apex to jibs
  pipe(b, cr, [0, topY + apexH - 0.2, 0], [15.5, topY + 1.7, 0], 0.06, 0x3b3f44, false);
  pipe(b, cr, [0, topY + apexH - 0.2, 0], [-5.8, topY + 1.6, 0], 0.06, 0x3b3f44, false);
  // trolley + twin hoist cables + solid hook block + suspended steel I-beam
  const tx = 11.4;
  b.block(cr, tx, topY + 0.65, 0, 0.55, 0.25, 0.62, 0x2f3236, 'metal');
  pipe(b, cr, [tx - 0.18, topY + 0.65, 0], [tx - 0.18, topY - hoistDrop, 0], 0.035, 0x2a2d30, false);
  pipe(b, cr, [tx + 0.18, topY + 0.65, 0], [tx + 0.18, topY - hoistDrop, 0], 0.035, 0x2a2d30, false);
  b.block(cr, tx, topY - hoistDrop - 0.8, 0, 0.42, 0.4, 0.35, 0xe0b020, 'metal');
  b.block(cr, tx, topY - hoistDrop - 1.6, 0, 0.45, 0.22, 2.8, 0x626970, 'metal'); // suspended steel beam load
}

/** Cozy corner neon Bar/Pub with backlit bottle racks, bar counter, stools and outdoor patio. */
export function tileBar(b: Builder, f: Frame, _rng: Rng, cx: number, cz: number) {
  const m = f.sub(cx, SW, cz + 1.5, 0);
  const X = 8.2, Z = 6.5, H = 4.6, T = 0.25;
  b.span(m, -X + T, -0.05, -Z + T, X - T, 0.05, Z - T, 0x5c422c, 'wood');
  b.span(m, -2.1, -0.05, -Z, 2.1, 0.05, -Z + T, 0x5c422c, 'wood'); // entrance threshold
  // front glazed facade with centered wide double entrance
  b.span(m, -X, 0, Z - T, X, H, Z, 0x4b3328, 'plaster'); // back wall
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? X - T : -X, x1 = sx > 0 ? X : -X + T;
    b.span(m, x0, 0, -Z + T, x1, H, Z - T, 0x4b3328, 'plaster');
  }
  b.span(m, -X, 0, -Z, -2.1, H, -Z + T, 0x4b3328, 'plaster');
  b.span(m, 2.1, 0, -Z, X, H, -Z + T, 0x4b3328, 'plaster');
  b.span(m, -2.1, 3.1, -Z, 2.1, H, -Z + T, 0x4b3328, 'plaster');
  b.span(m, -X - 0.2, H, -Z - 0.3, X + 0.2, H + 0.35, Z + 0.2, 0x2f3236, 'metal');
  // glowing neon БАР sign & strip
  b.box(m, 0, H + 0.85, -Z - 0.05, 1.85, 0.55, 0.08, 0x231b26, 'metal', false);
  b.signDecal(m, 0, H + 0.85, -Z - 0.14, 3.4, 0.92, Math.PI, 0xff49b0, 'БАР');
  b.box(m, -5.2, 2.8, -Z - 0.04, 2.1, 0.07, 0.05, 0xffaa2b, 'glow', false);
  b.box(m, 5.2, 2.8, -Z - 0.04, 2.1, 0.07, 0.05, 0xff49b0, 'glow', false);
  // interior: mahogany counter, backlit bottle display shelf, barstools, booth seats
  b.span(m, -4.8, 0, 2.4, 4.8, 1.15, 3.3, 0x4f301e, 'wood');
  b.span(m, -5.0, 1.15, 2.3, 5.0, 1.25, 3.4, 0x875838, 'wood');
  for (let x = -3.6; x <= 3.6; x += 1.45) b.block(m, x, 0, 1.5, 0.26, 0.42, 0.26, 0x9b2a2a, 'paint');
  b.span(m, -4.2, 1.3, 5.85, 4.2, 3.5, 6.2, 0x3b2419, 'wood');
  for (let y = 1.6; y <= 3.0; y += 0.7) {
    b.box(m, 0, y + 0.2, 5.78, 3.8, 0.05, 0.05, 0xffc65c, 'glow', false);
    for (let x = -3.4; x <= 3.4; x += 0.65)
      b.box(m, x, y + 0.3, 5.95, 0.08, 0.22, 0.08, ((Math.round(x * 3) % 2) ? 0x45c46a : 0xd47d2a), 'glass', false);
  }
  // sidewalk patio tables out front
  for (const sx of [-5.2, 5.2]) {
    b.block(f, cx + sx, SW, cz - 7.8, 0.65, 0.38, 0.65, 0x6b472b, 'wood');
    b.box(f, cx + sx, SW + 2.35, cz - 7.8, 1.4, 0.08, 1.4, 0xb8362a, 'paint', false);
  }
}

/** 24/7 street mini-market with stocked grocery aisles, refrigerated coolers and checkout counter. */
export function tileStore(b: Builder, f: Frame, _rng: Rng, cx: number, cz: number) {
  const m = f.sub(cx, SW, cz + 1.5, 0);
  const X = 8.4, Z = 6.6, H = 4.4, T = 0.25;
  b.span(m, -X + T, -0.05, -Z + T, X - T, 0.05, Z - T, 0xd8d4c8, 'paving');
  b.span(m, -2.2, -0.05, -Z, 2.2, 0.05, -Z + T, 0xd8d4c8, 'paving'); // entrance threshold
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? X - T : -X, x1 = sx > 0 ? X : -X + T;
    b.span(m, x0, 0, -Z, x1, H, Z, 0xeae5d8, 'plaster'); // full-depth side walls cover all 4 corners cleanly
  }
  b.span(m, -X + T, 0, Z - T, X - T, H, Z, 0xeae5d8, 'plaster');
  b.span(m, -X + T, 0, -Z, -2.2, 1.0, -Z + T, 0xeae5d8, 'plaster');
  b.span(m, 2.2, 0, -Z, X - T, 1.0, -Z + T, 0xeae5d8, 'plaster');
  b.span(m, -X + T, 1.0, -Z + 0.06, -2.2, 3.0, -Z + 0.18, 0x98c4d8, 'window');
  b.span(m, 2.2, 1.0, -Z + 0.06, X - T, 3.0, -Z + 0.18, 0x98c4d8, 'window');
  b.span(m, -X + T, 3.0, -Z, X - T, H, -Z + T, 0xeae5d8, 'plaster');
  b.span(m, -X - 0.2, H, -Z - 0.3, X + 0.2, H + 0.32, Z + 0.2, 0x3b72a8, 'paint');
  b.box(m, 0, H + 0.72, -Z - 0.05, 2.3, 0.48, 0.08, 0x2f3236, 'metal', false);
  b.signDecal(m, 0, H + 0.72, -Z - 0.14, 4.3, 0.85, Math.PI, 0x3fd07f, 'МАГАЗИН 24');
  // shelving gondolas + colorful goods + glow beverage coolers + checkout desk
  for (const ax of [-3.6, 0.6]) {
    b.span(m, ax - 0.45, 0, -2.5, ax + 0.45, 2.1, 3.2, 0xd8d8dc, 'metal');
    for (let z = -2.0; z <= 2.6; z += 1.1) {
      b.box(m, ax, 1.65, z, 0.38, 0.25, 0.35, z < 0 ? 0xd9483b : 0x3ba45c, 'paint', false);
    }
  }
  b.span(m, -7.2, 0, 5.5, 7.2, 2.5, 6.2, 0xcbe8f4, 'glass');
  b.box(m, 0, 2.4, 5.45, 6.8, 0.08, 0.05, 0x9cf0ff, 'glow', false);
  b.span(m, 3.8, 0, -4.4, 7.2, 1.0, -3.5, 0x3a6e9c, 'metal');
  b.crate(f, cx - 6.5, SW, cz - 8.2, 0.45, 0.2, 0x9b764e);
}

/** Fenced streetball basketball court with hoops, white painted markings and bleachers. */
export function tileCourt(b: Builder, f: Frame, _rng: Rng, cx: number, cz: number) {
  b.span(f, cx - BLOCK, 0, cz - BLOCK, cx + BLOCK, SW, cz + BLOCK, 0x5c6168, 'concrete');
  b.span(f, cx - 9.4, SW, cz - 10.2, cx + 9.4, SW + 0.04, cz + 10.2, 0xb85a3a, 'paint', false);
  // Blue key zones sit cleanly atop the orange court (20 mm raised, inset 2 cm from court ends)
  b.span(f, cx - 2.6, SW + 0.04, cz - 10.18, cx + 2.6, SW + 0.06, cz - 5.2, 0x2f5484, 'paint', false);
  b.span(f, cx - 2.6, SW + 0.04, cz + 5.2, cx + 2.6, SW + 0.06, cz + 10.18, 0x2f5484, 'paint', false);
  // White half-court line split around the center circle so paint boxes never overlap
  b.span(f, cx - 9.2, SW + 0.04, cz - 0.07, cx - 1.6, SW + 0.056, cz + 0.07, 0xf2f0e8, 'paint', false);
  b.span(f, cx + 1.6, SW + 0.04, cz - 0.07, cx + 9.2, SW + 0.056, cz + 0.07, 0xf2f0e8, 'paint', false);
  b.span(f, cx - 1.6, SW + 0.04, cz - 1.6, cx + 1.6, SW + 0.056, cz + 1.6, 0xf2f0e8, 'paint', false);
  // perimeter fence with entrances
  for (const s of [-1, 1]) {
    b.span(f, cx + s * 9.8 - 0.06, SW, cz - 10.5, cx + s * 9.8 + 0.06, SW + 2.6, cz - 2.2, 0x363a40, 'metal');
    b.span(f, cx + s * 9.8 - 0.06, SW, cz + 2.2, cx + s * 9.8 + 0.06, SW + 2.6, cz + 10.5, 0x363a40, 'metal');
    b.span(f, cx - 9.8, SW, cz + s * 10.5 - 0.06, cx + 9.8, SW + 2.6, cz + s * 10.5 + 0.06, 0x363a40, 'metal');
  }
  // two basketball hoops
  for (const sz of [-1, 1]) {
    const pz = cz + sz * 9.6;
    b.block(f, cx, SW, pz, 0.14, 1.85, 0.14, 0x23262b, 'metal');
    b.span(f, cx - 0.9, SW + 2.9, pz - sz * 0.48, cx + 0.9, SW + 4.1, pz - sz * 0.38, 0xf4f2ec, 'paint');
    b.box(f, cx, SW + 3.15, pz - sz * 0.72, 0.28, 0.04, 0.28, 0xe85a20, 'paint', false);
  }
  // sideline bench
  b.span(f, cx - 11.1, SW, cz - 5.5, cx - 10.2, SW + 0.5, cz + 5.5, 0x9b6e42, 'wood');
}
