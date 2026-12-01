import type { BlockMaterial } from '../blocks';
import { PLAYER_HEIGHT } from '../constants';
import type { TeamDef } from '../teams';
import { Builder, Frame, StatueDef } from './core';
import { bench, SW } from './props';

export const HALL_HALF = 12;
export const HALL_H = 9;

/**
 * Market stall with its keeper; open towards the frame's +Z, back wall at local z = -1.35, 4.6 m wide.
 * Pushes the shop (team '' = neutral) to the map data.
 */
export function shopStall(b: Builder, st: Frame, R: number, color: number, team: string) {
  // Back wall + cornice + solid header board behind the sign
  b.block(st, 0, R, -1.35, 2.1, 1.8, 0.15, 0xe9e1cc, 'plaster');
  b.box(st, 0, R + 3.66, -1.35, 2.18, 0.06, 0.19, color, 'paint', false);
  b.block(st, 0, R + 3.72, -1.32, 1.48, 0.36, 0.08, 0x2f3236, 'metal', false);
  b.signDecal(st, 0, R + 4.08, -1.22, 2.8, 0.62, 0, color, 'МАГАЗИН');
  // Front awning posts + flush slanted striped awning (starts cleanly at the back wall front z = -1.20)
  for (const x of [-2.1, 2.1]) b.block(st, x, R, 1.6, 0.09, 1.42, 0.09, 0x3a3d40, 'metal');
  const aw = st.tilt(0, R + 3.06, 0.28, 0, 0.16);
  const stripes = 7;
  for (let i = 0; i < stripes; i++) {
    const x = -2.3 + (i + 0.5) * (4.6 / stripes);
    const c = i % 2 ? 0xf4efe4 : color;
    b.box(aw, x, 0, 0, 2.3 / stripes, 0.035, 1.48, c, 'paint', false);
    b.box(aw, x, -0.195, 1.46, 2.3 / stripes, 0.16, 0.02, c, 'paint', false);
  }
  b.block(st, 0, R, 0.95, 1.5, 0.5, 0.32, 0x5c5f63, 'metal');
  b.box(st, 0, R + 1.04, 0.95, 1.62, 0.05, 0.42, 0x2f3236, 'metal');
  b.prop(st, 'trophy', 1.15, R + 1.09, 0.95, 1.0);
  b.prop(st, 'block', -1.15, R + 1.09, 0.95, 0.5, 0.3);
  for (const x of [-1.05, 1.05]) {
    b.block(st, x, R, -0.88, 0.55, 0.225, 0.26, 0x3a3d40, 'metal', false);
    b.prop(st, 'weapon-rack', x, R + 0.45, -0.88, 2.0);
  }
  // the keeper stands on a low step behind the counter (the character is short, the counter is not)
  const step = 0.5;
  b.block(st, 0, R, -0.15, 0.7, step / 2, 0.4, 0x3a3d40, 'metal');
  b.data.bases.push({ team, up: st.up(), shop: st.raw(0, R + 1.4, 1.2),
    keeper: { pos: st.p(0, R + step + PLAYER_HEIGHT / 2, -0.15), quat: st.rot(0) } });
}

/**
 * The base hall: crystal in the middle, square global-grid doorways (`4.5 × 4.5 m` at `h.x ∈ [-4.5, 0]`, `±13.5 m`
 * portal plane so a single Wall or Door piece seals it flush), open-underside side ramps to the roof, and the shop
 * built cleanly underneath the west ramp.
 */
export function genHall(b: Builder, f: Frame, team: TeamDef, cx: number, cz: number) {
  const h = f.sub(cx, 0, cz);
  const H = HALL_HALF, T = 0.4;
  const RT = SW + HALL_H; // roof top
  const PORTAL_Z = 13.5; // 3 × PIECE_CELL (4.5 m) global grid wall plane
  const DH = 4.5; // exact 1-piece height (PIECE_LEVEL = 4.5) above ground y = 0
  const WALL = 0xd4d1ca, GLASS = 0x51636e, DARK = 0x2f3236;

  // polished floor
  b.box(h, 0, SW + 0.02, 0, H - T, 0.02, H - T, 0x9a9b9c, 'concrete', false);
  // walls: k = 0 back (+z), 1 east (+x), 2 front (-z), 3 west; doorways sit in global grid lane h.x ∈ [-4.5, 0]
  for (let k = 0; k < 4; k++) {
    const w = h.sub(0, 0, 0, (k * Math.PI) / 2);
    const door = k % 2 === 0;
    const z = H - T / 2;
    // h.x ∈ [-4.5, 0] translates to w.x ∈ [-4.5, 0] on k = 0 (+z) and w.x ∈ [0, +4.5] on k = 2 (-z)
    const dx0 = k === 0 ? -4.5 : 0;
    const dx1 = k === 0 ? 0 : 4.5;
    const dMid = (dx0 + dx1) / 2;
    if (door) {
      b.span(w, -H, SW, H - T, dx0, RT, H, WALL, 'concrete');
      b.span(w, dx1, SW, H - T, H, RT, H, WALL, 'concrete');
      b.span(w, dx0, DH, H - T, dx1, RT, H, WALL, 'concrete');
      // Square 4.5 × 4.5 m global-grid portal vestibule protruding cleanly from z = H (12.0) to z = 13.5
      const jambW = 0.36;
      b.span(w, dx0 - jambW, 0, H, dx0, DH, PORTAL_Z, DARK, 'metal');
      b.span(w, dx1, 0, H, dx1 + jambW, DH, PORTAL_Z, DARK, 'metal');
      b.span(w, dx0 - jambW, DH, H, dx1 + jambW, DH + 0.36, PORTAL_Z, DARK, 'metal');
      // Glowing team strip frame strictly outside the clear 4.5 × 4.5 aperture
      b.box(w, dx0 - 0.18, DH * 0.5, PORTAL_Z + 0.03, 0.08, DH * 0.44, 0.03, team.color, 'glow', false);
      b.box(w, dx1 + 0.18, DH * 0.5, PORTAL_Z + 0.03, 0.08, DH * 0.44, 0.03, team.color, 'glow', false);
      b.box(w, dMid, DH + 0.18, PORTAL_Z + 0.03, 2.25, 0.07, 0.03, team.color, 'glow', false);
    } else b.block(w, 0, SW, z, H - T, HALL_H / 2, T / 2, WALL, 'concrete');

    // ribbon windows around the upper wall and solid wings
    for (const [y0, y1] of [[1.1, 3.0], [5.2, 7.6]]) for (const face of [H + 0.03, H - T - 0.03]) {
      const hy = (y1 - y0) / 2;
      if (door && y0 < DH) {
        if (dx0 + H > 1.8) b.box(w, (-H + dx0) / 2, SW + y0 + hy, face, (dx0 + H) / 2 - 0.55, hy, 0.02, GLASS, 'glass', false);
        if (H - dx1 > 1.8) b.box(w, (dx1 + H) / 2, SW + y0 + hy, face, (H - dx1) / 2 - 0.55, hy, 0.02, GLASS, 'glass', false);
      } else b.box(w, 0, SW + y0 + hy, face, H - 0.6, hy, 0.02, GLASS, 'glass', false);
    }
    b.box(w, 0, RT - 0.3, H + 0.05, k % 2 === 0 ? H + 0.08 : H + 0.02, 0.05, 0.03, team.color, 'glow', false);
  }

  // Open-underside sloped ramp decks along east (+x) & west (-x) walls, supported at the upper roof junction
  const RX0 = 8.5, RX1 = 11.5, RZ = 8;
  const slope = Math.atan2(HALL_H, 2 * RZ);
  const rampHalfLen = Math.hypot(RZ, HALL_H / 2);
  for (const s of [-1, 1]) {
    const lo = -s * RZ, hi = s * RZ;
    const midX = s * ((RX0 + RX1) / 2);
    const slabF = h.tilt(midX, SW + HALL_H / 2, 0, 0, -s * slope);
    b.box(slabF, 0, -0.225, 0, (RX1 - RX0) / 2, 0.225, rampHalfLen, 0xb8b3a8, 'concrete');
    // Structural steel post supporting the inner edge at the high end (inset 4 cm under ramp soffit)
    b.block(h, s * (RX0 + 0.18), SW, hi - s * 0.25, 0.14, (HALL_H - 0.55) / 2, 0.14, DARK, 'metal');
    const railX = s * (RX0 - 0.04);
    const rail = h.tilt(railX, SW + HALL_H / 2 + 0.84, 0, 0, -s * slope);
    b.box(rail, 0, 0, 0, 0.02, 0.028, rampHalfLen - 0.04, DARK, 'metal', false);
    for (const t of [0, 0.35, 0.65, 1]) {
      const rz = lo + (hi - lo) * t;
      const ry = SW + HALL_H * t;
      b.block(h, railX, ry, rz, 0.032, 0.445, 0.032, DARK, 'metal', false);
    }
    // Warm architectural strip lighting underneath the high ramp soffit
    b.box(h, midX, SW + HALL_H * 0.72, hi * 0.62, 0.2, 0.03, 2.2, 0xfff0cc, 'glow', false);
  }

  const HI = H - T;
  const roof = (x0: number, x1: number, z0: number, z1: number) =>
    b.box(h, (x0 + x1) / 2, RT - 0.2, (z0 + z1) / 2, (x1 - x0) / 2, 0.2, (z1 - z0) / 2, 0xbdb8ae, 'concrete');
  roof(-RX0, RX0, -HI, HI);
  roof(RX0, HI, -HI, 2); roof(RX0, HI, RZ, HI); roof(RX1, HI, 2, RZ);
  roof(-HI, -RX0, -2, HI); roof(-HI, -RX0, -HI, -RZ); roof(-HI, -RX1, -RZ, -2);
  for (const s of [-1, 1]) {
    // Open post-and-rail safety guardrails around each roof stairwell opening (open at z = s * RZ where the ramp arrives)
    const rx = s * (RX0 - 0.12);
    const postH = 0.042;
    for (const z of [s * 2, s * 5, s * 8]) b.block(h, rx, RT, z, postH, 0.445, postH, DARK, 'metal');
    for (const x of [s * ((RX0 + RX1) / 2), s * (RX1 + 0.05)]) b.block(h, x, RT, s * 2, postH, 0.445, postH, DARK, 'metal');
    const zSpanHalf = 3.0 - postH; // connects z = s*2..s*8 posts cleanly between post faces
    const xEnd = s * (RX1 + 0.05);
    const xMid = (rx + xEnd) / 2;
    const xSpanHalf = Math.abs(xEnd - rx) / 2 - postH;
    for (const [y, hy] of [[0.44, 0.025], [0.84, 0.028]]) {
      b.box(h, rx, RT + y, s * 5, 0.022, hy, zSpanHalf, DARK, 'metal');
      b.box(h, xMid, RT + y, s * 2, xSpanHalf, hy, 0.022, DARK, 'metal');
    }
  }
  for (const x of [-5, 0, 5]) b.box(h, x, RT - 0.45, 0, 0.25, 0.02, H - 3, 0xfff4dc, 'glow', false);
  for (let k = 0; k < 4; k++) {
    const w = h.sub(0, 0, 0, (k * Math.PI) / 2);
    const inset = k % 2 ? 0.3 : 0;
    const capInset = k % 2 ? 0.33 : -0.03;
    for (const s of [-1, 1]) {
      const c = s * (H - inset + 2.5) / 2, len = (H - inset - 2.5) / 2;
      b.block(w, c, RT, H - 0.15, len, 0.5, 0.15, WALL, 'concrete');
      const cc = s * (H - capInset + 2.5) / 2, clen = (H - capInset - 2.5) / 2;
      b.block(w, cc, RT + 1, H - 0.15, clen, 0.04, 0.18, team.color, 'paint', false);
    }
  }
  // Sign backing sits proud of outer ribbon glass (z = ±12.05) so metal and glass never share a coplanar plane
  b.box(h, 0, SW + 6.0, -H - 0.085, 3.8, 0.58, 0.025, DARK, 'metal', false);
  b.box(h, 0, SW + 6.0, H + 0.085, 3.8, 0.58, 0.025, DARK, 'metal', false);
  b.signDecal(h, 0, SW + 6.0, -H - 0.13, 7, 1.1, Math.PI, team.color, team.name.toUpperCase());
  b.signDecal(h, 0, SW + 6.0, H + 0.13, 7, 1.1, 0, team.color, team.name.toUpperCase());

  // the crystal on its pedestal + fortification ring (pedestal stays strictly inside ±1.50 so fort blocks at ±2 never clip or Z-fight)
  b.box(h, 0, SW + 0.05, 0, 1.48, 0.05, 1.48, DARK, 'metal', false);
  b.box(h, 0, SW + 0.12, 0, 1.44, 0.02, 1.44, team.color, 'glow', false);
  b.block(h, 0, SW + 0.14, 0, 1.32, 0.25, 1.32, 0xd8d2c4, 'stone');
  b.block(h, 0, SW + 0.64, 0, 0.90, 0.18, 0.90, 0xe4dfd2, 'stone');
  const cy = SW + 2.8;
  const fort: StatueDef['fort'] = [];
  const layers: BlockMaterial[] = ['stone', 'metal'];
  layers.forEach((material, y) => {
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++)
      if (Math.abs(i) === 2 || Math.abs(j) === 2) fort.push({ pos: h.p(i, SW + 0.5 + y, j), material });
  });
  b.data.statues.push({ team: team.id, pos: h.p(0, cy + 2.5, 0), bed: h.p(0, cy, 0), up: f.up(), color: team.color, fort });

  // Interior structural columns framing the doorways and roof corner beacons
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = sx * 5.2, pz = sz * (H - T - 0.45);
    b.block(h, px, SW, pz, 0.36, 0.225, 0.36, 0xd8d2c4, 'stone');
    b.block(h, px, SW + 0.45, pz, 0.24, (HALL_H - 1.25) / 2, 0.24, DARK, 'metal');
    b.block(h, px, RT - 0.80, pz, 0.34, 0.20, 0.34, DARK, 'metal');
    b.box(h, px, SW + 4.325, pz, 0.26, 3.625, 0.06, team.color, 'glow', false);
    b.box(h, px, SW + 4.325, pz, 0.06, 3.625, 0.26, team.color, 'glow', false);
    // Roof corner architectural beacons tucked cleanly inside the parapet corners
    const rx = sx * (H - 0.72), rz = sz * (H - 0.72);
    b.block(h, rx, RT, rz, 0.36, 0.80, 0.36, DARK, 'metal', false);
    b.block(h, rx, RT + 1.60, rz, 0.26, 0.22, 0.26, team.color, 'glow', false);
    b.block(h, rx, RT + 2.04, rz, 0.38, 0.06, 0.38, DARK, 'metal', false);
  }

  // spawn in the back-right quarter, looking towards the front door (floor slab top is SW + 0.04)
  const [spx, spz] = [5, 6];
  b.floorDecal(h, 'spawn', spx, SW + 0.04, spz, 3.2, 3.2, 0, team.color);
  b.floorDecal(h, 'text', spx, SW + 0.04, spz - 3.6, 4.2, 1.05, 0, team.color, team.name);
  b.data.spawns[team.id] = { pos: h.p(spx, SW + PLAYER_HEIGHT / 2 + 0.05, spz), quat: f.rot(0), yaw: 0 };

  // Shop neatly housed in the spacious open arcade underneath the west ramp (opening towards +X into the hall)
  shopStall(b, h.sub(-9.95, 0, -4.6, Math.PI / 2), SW, team.color, team.id);
  // Decorative rest/supply bench tucked under the opposite east ramp overhang
  bench(b, h, 9.9, 5.2, -Math.PI / 2);
}

/** Hall doors and the crystal stands, hall-local → face-local. */
export function hallNav(cx: number, cz: number) {
  const H = HALL_HALF;
  const dx = -2.25; // centre of the global-grid 4.5 × 4.5 m doorway aperture (h.x ∈ [-4.5, 0])
  return {
    hall: { c: [cx, cz] as [number, number], half: H },
    doors: [{ out: [cx + dx, cz - H - 3] as [number, number], in: [cx + dx, cz - H + 3] as [number, number] },
      { out: [cx + dx, cz + H + 3] as [number, number], in: [cx + dx, cz + H - 3] as [number, number] }],
    bedStands: [[cx, cz - 4], [cx + 4, cz]] as [number, number][],
    patrol: [[cx - 5, cz - 7], [cx + 5, cz - 7]] as [number, number][],
  };
}
