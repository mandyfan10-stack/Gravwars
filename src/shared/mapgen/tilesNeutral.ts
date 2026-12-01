import type { Rng } from '../math';
import { Builder, Frame } from './core';
import { bench, crates, SW } from './props';
import { shopStall } from './tileHall';
import { NEUTRAL } from './tilesTypes';

/** Market: a canopy over a neutral shop stall, crates, benches. The stall opens towards `yaw`. */
export function tileMarket(b: Builder, f: Frame, rng: Rng, cx: number, cz: number, yaw: number) {
  const m = f.sub(cx, 0, cz, yaw);
  for (const x of [-6, 6]) for (const z of [-5, 5]) b.block(m, x, SW, z, 0.15, 2.4, 0.15, 0x2f3236, 'metal');
  b.box(m, 0, SW + 4.95, 0, 6.6, 0.15, 5.6, 0xe6e2da, 'concrete', false);
  shopStall(b, m.sub(0, 0, -1.5), SW, NEUTRAL, '');
  const mSpots: [number, number][] = [[-8.2, -8], [-8.2, 0], [-8.2, 8], [8.2, -8], [8.2, 0], [8.2, 8]];
  for (let k = 0; k < 3; k++) {
    const [sx, sz] = mSpots.splice(rng.int(0, mSpots.length - 1), 1)[0];
    crates(b, m, rng, sx, SW, sz);
  }
  for (const x of [-4, 4]) bench(b, m, x, 8, Math.PI);
}

/** Full-tile Grand Museum with tall atrium, T-Rex dinosaur skeleton, Ancient King statue and display exhibits. */
export function tileMuseum(b: Builder, f: Frame, _rng: Rng, cx: number, cz: number) {
  const m = f.sub(cx, SW, cz, 0);
  const X = 11.2, Z = 11.2, H = 8.4, T = 0.5;
  const STONE = 0xe8e2d2, TRIM = 0xc9beaa, DARK = 0x2f3236, GOLD = 0xd9a834, BONE = 0xf0ead6;
  // Travertine marble floor (inset inside stone walls, plus thresholds in both doorways)
  b.span(m, -X + T, -0.05, -Z + T, X - T, 0.08, Z - T, 0xd6cfc0, 'paving');
  b.span(m, -2.4, -0.05, -Z, 2.4, 0.08, -Z + T, 0xd6cfc0, 'paving');
  b.span(m, -2.4, -0.05, Z - T, 2.4, 0.08, Z, 0xd6cfc0, 'paving');
  // Enclosed side walls (±X) with solid corner piers, lower marble plinth, upper stone entablature & mullioned glass windows
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? X - T : -X;
    const x1 = sx > 0 ? X : -X + T;
    b.span(m, x0, 0, -Z, x1, H, -5.8, STONE, 'stone');
    b.span(m, x0, 0, 5.8, x1, H, Z, STONE, 'stone');
    b.span(m, x0, 0, -5.8, x1, 2.2, 5.8, STONE, 'stone');
    b.span(m, x0, 6.0, -5.8, x1, H, 5.8, STONE, 'stone');
    // Structural pilasters dividing the tall window bays so walls always read solidly
    for (const pz of [-2.0, 2.0]) b.span(m, x0, 2.2, pz - 0.35, x1, 6.0, pz + 0.35, TRIM, 'stone');
    b.span(m, x0 + 0.12, 2.2, -5.8, x1 - 0.12, 6.0, -2.35, 0x9ab3b8, 'window');
    b.span(m, x0 + 0.12, 2.2, -1.65, x1 - 0.12, 6.0, 1.65, 0x9ab3b8, 'window');
    b.span(m, x0 + 0.12, 2.2, 2.35, x1 - 0.12, 6.0, 5.8, 0x9ab3b8, 'window');
  }
  // Two symmetric framed grand entrances: Front (-Z) and Rear (+Z), trimmed to ±(X - T) so corners never overlap side walls
  for (const sz of [-1, 1]) {
    const z0 = sz > 0 ? Z - T : -Z;
    const z1 = sz > 0 ? Z : -Z + T;
    b.span(m, -X + T, 0, z0, -2.4, H, z1, STONE, 'stone');
    b.span(m, 2.4, 0, z0, X - T, H, z1, STONE, 'stone');
    b.span(m, -2.4, 4.4, z0, 2.4, H, z1, STONE, 'stone');
    // Portal metal jambs + header frame + classical portico pillars & МУЗЕЙ sign
    b.box(m, -2.44, 2.18, sz * (Z + 0.04), 0.16, 2.18, 0.34, DARK, 'metal');
    b.box(m, 2.44, 2.18, sz * (Z + 0.04), 0.16, 2.18, 0.34, DARK, 'metal');
    b.box(m, 0, 4.52, sz * (Z + 0.04), 2.6, 0.16, 0.34, DARK, 'metal');
    for (const pxCol of [-8.8, -4.4, 4.4, 8.8]) b.block(m, pxCol, 0, sz * (Z + 0.55), 0.42, H / 2, 0.42, 0xf0ebe0, 'stone');
    b.box(m, 0, 6.1, sz * (Z + 0.12), 2.7, 0.62, 0.08, DARK, 'metal', false);
    b.signDecal(m, 0, 6.1, sz * (Z + 0.21), 5.1, 1.1, sz < 0 ? Math.PI : 0, GOLD, 'МУЗЕЙ');
  }
  // Roof slab with a real circular oculus hole (r = 4.2 m) straight above the central exhibits
  const R = 4.2, RX = X + 0.45, RZ = Z + 0.55;
  b.span(m, -RX, H, -RZ, RX, H + 0.45, -R, STONE, 'stone');
  b.span(m, -RX, H, R, RX, H + 0.45, RZ, STONE, 'stone');
  const STEPS = 16;
  const stepZ = (2 * R) / STEPS;
  for (let i = 0; i < STEPS; i++) {
    const za = -R + i * stepZ;
    const zb = za + stepZ;
    const zMid = (za + zb) * 0.5;
    const hx = Math.sqrt(Math.max(0.25, R * R - zMid * zMid));
    b.span(m, -RX, H, za, -hx, H + 0.45, zb, STONE, 'stone');
    b.span(m, hx, H, za, RX, H + 0.45, zb, STONE, 'stone');
  }
  // Decorative circular curb ring framing the open oculus (hz = 0.62 fits cleanly edge-to-edge without segment overlap)
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const rb = m.sub(Math.cos(a) * R, H + 0.22, Math.sin(a) * R, -a);
    b.box(rb, 0, 0, 0, 0.28, 0.28, 0.62, TRIM, 'stone', false);
  }

  // --- Exhibit 1: Dinosaur Skeleton (west wing) ---
  const dx = -5.0, dz = 1.6;
  b.span(m, dx - 3.6, 0.08, dz - 5.2, dx + 3.2, 0.72, dz + 5.2, 0x8e897f, 'stone'); // plinth
  // legs + clawed feet
  for (const sx of [-1.0, 1.0]) {
    b.block(m, dx + sx, 0.72, dz, 0.28, 1.5, 0.32, BONE, 'stone');
    b.box(m, dx + sx, 0.82, dz - 0.45, 0.42, 0.1, 0.52, BONE, 'stone', false);
  }
  // pelvis & angled articulated spine + curved ribs
  b.box(m, dx, 3.6, dz + 0.2, 0.75, 0.45, 0.65, BONE, 'stone', false);
  for (let i = 0; i < 6; i++) {
    const zSeg = dz + 0.5 + i * 0.72;
    const ySeg = 3.55 - i * 0.26;
    b.box(m, dx, ySeg, zSeg, 0.22 - i * 0.025, 0.2, 0.32, BONE, 'stone', false); // tail
  }
  for (let i = 0; i < 5; i++) {
    const zSeg = dz - 0.55 - i * 0.62;
    const ySeg = 3.7 + i * 0.22;
    b.box(m, dx, ySeg, zSeg, 0.22, 0.22, 0.28, BONE, 'stone', false); // spine
    for (const sx of [-1, 1]) {
      b.box(m, dx + sx * 0.655, ySeg - 0.45, zSeg, 0.355, 0.09, 0.09, BONE, 'stone', false);
      b.box(m, dx + sx * 1.1, ySeg - 0.81, zSeg, 0.09, 0.45, 0.09, BONE, 'stone', false);
    }
  }
  // T-Rex skull + open jaw + fangs
  b.block(m, dx, 4.65, dz - 3.9, 0.62, 0.48, 1.05, BONE, 'stone');
  b.box(m, dx, 4.18, dz - 4.0, 0.46, 0.16, 0.92, BONE, 'stone', false);
  for (let z = -4.6; z <= -3.3; z += 0.4) b.box(m, dx, 4.5, dz + z, 0.35, 0.1, 0.08, 0xffffff, 'paint', false);

  // --- Exhibit 2: Ancient King Golden Statue (east wing) ---
  const kx = 5.0, kz = 1.6;
  b.span(m, kx - 2.6, 0.08, kz - 2.6, kx + 2.6, 0.95, kz + 2.6, 0x3b3d42, 'stone');
  b.span(m, kx - 1.9, 0.95, kz - 1.9, kx + 1.9, 1.75, kz + 1.9, 0xe8e2d2, 'stone');
  b.box(m, kx, 1.8, kz, 1.7, 0.08, 1.7, GOLD, 'glow', false);
  // armored legs, torso, royal crimson cape, golden bearded head & crown, scepter/sword
  for (const sx of [-0.45, 0.45]) b.block(m, kx + sx, 1.82, kz, 0.32, 0.95, 0.32, 0xb88b2e, 'metal');
  b.block(m, kx, 3.72, kz, 0.85, 0.95, 0.55, GOLD, 'metal');
  b.box(m, kx, 3.4, kz + 0.72, 1.05, 1.55, 0.16, 0x8f242c, 'paint', false); // royal cape
  b.block(m, kx, 5.65, kz, 0.48, 0.52, 0.48, GOLD, 'metal'); // head
  b.box(m, kx, 6.72, kz, 0.54, 0.25, 0.54, 0xffd23f, 'glow', false); // golden crown
  b.block(m, kx + 1.32, 2.2, kz - 0.55, 0.1, 2.5, 0.1, GOLD, 'metal'); // tall royal greatsword / staff
  b.box(m, kx + 1.32, 4.95, kz - 0.55, 0.52, 0.1, 0.12, GOLD, 'metal', false);

  // --- Glass display vitrines & wall art (flanking the central doorway corridor so both -Z and +Z entries have clear sightline) ---
  for (const [vx, vz, col] of [[-4.8, 6.6, GOLD], [4.8, 6.6, 0xffd23f], [-5.0, -5.8, 0x38d8f0], [5.0, -5.8, 0xff5a8a]]) {
    b.block(m, vx, 0.08, vz, 0.75, 0.55, 0.75, 0x3b3d42, 'stone');
    b.box(m, vx, 1.85, vz, 0.72, 0.65, 0.72, 0x98c4d8, 'window', true);
    b.box(m, vx, 1.65, vz, 0.26, 0.28, 0.26, col, 'glow', false);
  }
  for (const sx of [-4.5, 0, 4.5]) {
    b.box(m, sx, 3.6, Z - T - 0.08, 1.55, 1.05, 0.06, GOLD, 'metal', false);
    b.box(m, sx, 3.6, Z - T - 0.12, 1.35, 0.85, 0.04, sx === 0 ? 0x2b5f8a : sx < 0 ? 0xb44c34 : 0x458048, 'paint', false);
  }
}

/** Square in the middle of a neutral face: two crystal generators, the middle stays open. */
export function tileSquare(b: Builder, f: Frame, cx: number, cz: number) {
  b.span(f, cx - 8, SW, cz - 8, cx + 8, SW + 0.03, cz + 8, 0xbdb39b, 'paving', false);
  for (const sx of [-1, 1]) {
    const x = cx + sx * 6, z = cz;
    b.block(f, x, SW, z, 1.4, 0.08, 1.4, 0xa89676, 'stone');
    b.data.crystalSpots.push({ pos: f.p(x, SW + 0.16, z), up: f.up() });
    b.hull(f, [[x, SW + 2.6, z], [x, SW + 0.9, z], [x + 0.45, SW + 1.6, z], [x - 0.45, SW + 1.6, z], [x, SW + 1.6, z + 0.45], [x, SW + 1.6, z - 0.45]], 0x8af5ff, 'glow', false);
  }
  for (const [x, z] of [[-8.8, -8.8], [8.8, -8.8], [-8.8, 8.8], [8.8, 8.8]]) b.tree(f, cx + x, SW, cz + z, 0.9, 'tree');
}
