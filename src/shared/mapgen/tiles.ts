import type { Rng } from '../math';
import type { TeamDef } from '../teams';
import { Builder, Frame } from './core';
import { bus, BUS_COLORS, car, CAR_COLORS, STOREY } from './props';
import { genHall, HALL_H, HALL_HALF, hallNav, shopStall } from './tileHall';
import { tileAlley, tileBar, tileConstruction, tileCourt, tileHouses, tileOffice, tileParking, tileStore, tileTower } from './tilesCity';
import { tileMarket, tileMuseum, tileSquare } from './tilesNeutral';
import { tileAbyss, tileGreenPond, tilePark, tilePipeline, tilePipes, tilePlaza } from './tilesTerrain';
import type { Tile } from './tilesTypes';

export * from './tilesTypes';
export { HALL_H, HALL_HALF, hallNav, shopStall, STOREY };

/** Fill one tile of a face. */
export function fillTile(b: Builder, f: Frame, rng: Rng, t: Tile, cx: number, cz: number, team: TeamDef | null, maxH?: number) {
  switch (t.kind) {
    case 'tower': tileTower(b, f, rng, cx, cz, maxH); break;
    case 'office': tileOffice(b, f, rng, cx, cz, maxH); break;
    case 'houses': tileHouses(b, f, rng, cx, cz); break;
    case 'alley': tileAlley(b, f, rng, cx, cz, maxH); break;
    case 'parking': tileParking(b, f, rng, cx, cz); break;
    case 'construction': tileConstruction(b, f, rng, cx, cz, maxH); break;
    case 'park': case 'pond': tilePark(b, f, rng, cx, cz, team?.id ?? '', t.kind); break;
    case 'greenpond': tileGreenPond(b, f, rng, cx, cz, team?.id ?? ''); break;
    case 'plaza': tilePlaza(b, f, rng, cx, cz, team?.id ?? ''); break;
    case 'abyss': tileAbyss(b, f, rng, cx, cz); break;
    case 'pipes': tilePipes(b, f, rng, cx, cz); break;
    case 'pipeline': tilePipeline(b, f, rng, cx, cz); break;
    case 'bar': tileBar(b, f, rng, cx, cz); break;
    case 'store': tileStore(b, f, rng, cx, cz); break;
    case 'court': tileCourt(b, f, rng, cx, cz); break;
    case 'museum': tileMuseum(b, f, rng, cx, cz); break;
    case 'market': tileMarket(b, f, rng, cx, cz, Math.atan2(-Math.sign(t.i), -Math.sign(t.j))); break;
    case 'square': tileSquare(b, f, cx, cz); break;
    case 'hall': genHall(b, f, team!, cx, cz); break;
  }
}

/** Parked cars and buses along a tile's side of a road (`open`: the face rim). */
export function parkCars(b: Builder, s: Frame, rng: Rng, H: number, open: boolean, avoid: (a: number) => boolean) {
  const lane = -4.9; // at the kerb of this tile's half of the 12 m road
  for (let a = -H + 9; a <= H - 9; a += rng.range(5.8, 9)) {
    if (!rng.chance(open ? 0.1 : 0.22) || avoid(a)) continue;
    if (!open && rng.chance(0.15) && a <= 0 && !avoid(a + 3.5) && !avoid(a + 8)) {
      bus(b, s, a + 3.5, lane + 0.3, Math.PI / 2 + (rng.chance(0.5) ? 0 : Math.PI), rng.pick(BUS_COLORS));
      a += 9.5;
    } else car(b, s, a, lane, Math.PI / 2 + (rng.chance(0.5) ? 0 : Math.PI), rng.pick(CAR_COLORS));
  }
}
