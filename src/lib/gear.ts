import type { GearState } from "./types";

export type GearTileCode = keyof GearState;

const TAPE_FAMILY = new Set<GearTileCode>(["FT", "B", "CB"]);

function maxLocation(tile: GearTileCode): number {
  return tile === "FT" ? 4 : 5;
}

export function applyGearTileSelection(current: GearState, tile: GearTileCode, location: number): GearState {
  if (location < 1 || location > maxLocation(tile)) return current;
  const prev = current[tile] ?? [];
  const set = new Set(prev);
  if (set.has(location)) {
    set.delete(location);
  } else {
    set.add(location);
  }
  const nextArr = [...set].sort((a, b) => a - b);
  const next: GearState = { ...current };
  if (nextArr.length === 0) {
    next[tile] = [];
  } else {
    next[tile] = nextArr;
    if (TAPE_FAMILY.has(tile)) {
      for (const other of TAPE_FAMILY) {
        if (other !== tile) next[other] = [];
      }
    }
  }
  return next;
}

function normalizeGearKeyArray(v: unknown, max: number): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const nums = v
    .map((x) => (typeof x === "number" && Number.isFinite(x) ? Math.floor(x) : NaN))
    .filter((n) => n >= 1 && n <= max);
  return [...new Set(nums)].sort((a, b) => a - b);
}

/** Migrate legacy single-number values and coerce stored JSON to `number[]` per key. */
export function normalizeGearFromStorage(raw: unknown): GearState {
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  const out: GearState = {};
  for (const key of ["FT", "B", "CB", "INJ"] as const) {
    const max = key === "FT" ? 4 : 5;
    const v = o[key];
    if (typeof v === "number" && Number.isFinite(v)) {
      const n = Math.floor(v);
      if (n >= 1 && n <= max) out[key] = [n];
      continue;
    }
    const arr = normalizeGearKeyArray(v, max);
    if (arr) out[key] = arr;
  }
  return out;
}

export function gearLocationsForTile(tile: GearTileCode): number {
  return maxLocation(tile);
}
