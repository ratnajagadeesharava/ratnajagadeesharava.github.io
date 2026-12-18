/**
 * The whole floor as one plan: the owner's flat (UNIT8, unchanged, ids unprefixed) and flats
 * 1–7 (ids prefixed f1-…f7-), each traced from its own drawing, plus the corridor and core
 * (ids prefixed core-). Built once, deterministically.
 */
import type { Plan } from '../types';
import { UNIT8 } from '../unit8';
import { buildCore, flatFaces } from './core';
import { FLAT1, FLAT4, FLAT5 } from './large';
import { FLAT2, FLAT3, FLAT6, FLAT7 } from './small';

export function buildFloor(): Plan {
  const flats = [FLAT1, FLAT2, FLAT3, FLAT4, FLAT5, FLAT6, FLAT7, UNIT8];
  const core = buildCore(flatFaces(flats));
  const parts = [...flats, core];
  return {
    rooms: parts.flatMap((p) => p.rooms),
    walls: parts.flatMap((p) => p.walls),
    openings: parts.flatMap((p) => p.openings),
    obstacles: parts.flatMap((p) => p.obstacles),
    slabs: parts.flatMap((p) => p.slabs),
    // the neighbouring massing UNIT8 carries is the floor itself now
    context: [],
    ceiling: UNIT8.ceiling,
    flats: flats.flatMap((p) => p.flats).sort((a, b) => a.number - b.number),
    core: core.core,
  };
}

export const FLOOR: Plan = buildFloor();
