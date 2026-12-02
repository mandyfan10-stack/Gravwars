import type { Rng } from '../math';

/** Random city sections, plus the special tiles of team faces (hall) and neutral faces (square, market, museum). */
export type TileKind = 'tower' | 'office' | 'houses' | 'alley' | 'park' | 'pond' | 'greenpond'
  | 'parking' | 'construction' | 'plaza' | 'museum' | 'abyss' | 'pipes' | 'pipeline'
  | 'bar' | 'store' | 'court' | 'hall' | 'square' | 'market';

export interface Tile { i: number; j: number; kind: TileKind }

/** Pond of a tile, relative to the tile centre: centre offset and half size. */
export const PONDS: Partial<Record<TileKind, { dx: number; dz: number; hx: number; hz: number }>> = {
  park: { dx: 3, dz: 2, hx: 4.5, hz: 3.5 },
  pond: { dx: 0, dz: 1, hx: 8, hz: 6 },
  greenpond: { dx: 0, dz: 0, hx: 9.5, hz: 9.5 },
};

export const pondRect = (kind: TileKind, cx: number, cz: number) => {
  const p = PONDS[kind]!;
  return { x0: cx + p.dx - p.hx, x1: cx + p.dx + p.hx, z0: cz + p.dz - p.hz, z1: cz + p.dz + p.hz };
};

/** Through-slab chasm pit carved into the void (`abyss` and `pipes`). */
export const ABYSS: Partial<Record<TileKind, { dx: number; dz: number; hx: number; hz: number }>> = {
  abyss: { dx: 0, dz: 0, hx: 8.5, hz: 8.5 },
  pipes: { dx: 0, dz: 0, hx: 8.5, hz: 8.5 },
};

export const abyssRect = (kind: TileKind, cx: number, cz: number) => {
  const a = ABYSS[kind]!;
  return { x0: cx + a.dx - a.hx, x1: cx + a.dx + a.hx, z0: cz + a.dz - a.hz, z1: cz + a.dz + a.hz };
};

/** Tiles whose block is not a uniform paved sidewalk (their own ground or open pit). */
export const OWN_GROUND = new Set<TileKind>(['alley', 'park', 'pond', 'greenpond', 'parking', 'abyss', 'pipes', 'court']);

/** Neutral shops' colour. */
export const NEUTRAL = 0x4f7f9f;

export const yawOf = (rng: Rng) => rng.int(0, 3) * (Math.PI / 2);
