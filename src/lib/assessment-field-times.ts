import type { Assessment, GearState } from "./types";

const GEAR_TILES = ["FT", "B", "CB", "INJ"] as const;

export function positiveFieldKey(name: string): string {
  return `positive:${name}`;
}

export function negativeFieldKey(name: string): string {
  return `negative:${name}`;
}

export function gearFieldKey(tile: string): string {
  return `gear:${tile}`;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function numberValue(map: Record<string, number> | undefined, key: string): number {
  if (!map || !Object.prototype.hasOwnProperty.call(map, key)) return 0;
  const n = map[key];
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/** Stamp only fields that changed in this patch so independent factors keep their own times. */
export function stampAssessmentPatch(
  base: Assessment,
  patch: Partial<Assessment>,
  at: string,
): Record<string, string> {
  const times = { ...(base.fieldUpdatedAt ?? {}) };
  if (patch.positive) {
    const keys = new Set([...Object.keys(base.positive ?? {}), ...Object.keys(patch.positive)]);
    for (const key of keys) {
      if (numberValue(base.positive, key) !== numberValue(patch.positive, key)) {
        times[positiveFieldKey(key)] = at;
      }
    }
  }
  if (patch.negative) {
    const keys = new Set([...Object.keys(base.negative ?? {}), ...Object.keys(patch.negative)]);
    for (const key of keys) {
      if (numberValue(base.negative, key) !== numberValue(patch.negative, key)) {
        times[negativeFieldKey(key)] = at;
      }
    }
  }
  if (patch.gear) {
    for (const tile of GEAR_TILES) {
      const before = (base.gear ?? {})[tile] ?? [];
      const after = patch.gear[tile] ?? [];
      if (!jsonEqual(before, after)) times[gearFieldKey(tile)] = at;
    }
  }
  if ("wet" in patch && !jsonEqual(base.wet ?? null, patch.wet ?? null)) times.wet = at;
  if ("defecation" in patch && !jsonEqual(base.defecation ?? null, patch.defecation ?? null)) {
    times.defecation = at;
  }
  if ("urinationObserved" in patch && Boolean(base.urinationObserved) !== Boolean(patch.urinationObserved)) {
    times.urinationObserved = at;
  }
  if ("fetlockTape" in patch && !jsonEqual(base.fetlockTape ?? null, patch.fetlockTape ?? null)) {
    times.fetlockTape = at;
  }
  if (patch.notes !== undefined && patch.notes !== base.notes) times.notes = at;
  return times;
}

export function persistGearForSync(gear: GearState | undefined): GearState {
  return { ...(gear ?? {}) };
}

/** Explicit clears that JSON would otherwise drop. */
export function persistAssessmentForSync(assessment: Assessment): Assessment {
  return {
    ...assessment,
    positive: { ...assessment.positive },
    negative: { ...assessment.negative },
    gear: persistGearForSync(assessment.gear),
    wet: assessment.wet ?? null,
    defecation: assessment.defecation ?? null,
    urinationObserved: assessment.urinationObserved ?? false,
    fetlockTape: assessment.fetlockTape ?? null,
    fieldUpdatedAt: { ...(assessment.fieldUpdatedAt ?? {}) },
    notes: assessment.notes ?? "",
  };
}
