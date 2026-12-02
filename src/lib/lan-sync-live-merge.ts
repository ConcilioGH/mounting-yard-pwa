import type { Assessment, GearState } from "@/lib/types";
import {
  gearFieldKey,
  negativeFieldKey,
  persistAssessmentForSync,
  positiveFieldKey,
} from "@/lib/assessment-field-times";

function stamp(value: unknown): number {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

function timesOf(entry: Assessment | undefined): Record<string, string> {
  return entry?.fieldUpdatedAt && typeof entry.fieldUpdatedAt === "object" ? entry.fieldUpdatedAt : {};
}

function fieldStamp(entry: Assessment | undefined, key: string, present: boolean): number {
  const explicit = stamp(timesOf(entry)[key]);
  if (explicit) return explicit;
  return present ? stamp(entry?.updatedAt) : 0;
}

function mergeNumberMap(
  local: Assessment | undefined,
  remote: Assessment | undefined,
  side: "positive" | "negative",
): { map: Record<string, number>; times: Record<string, string> } {
  const localMap = (side === "positive" ? local?.positive : local?.negative) ?? {};
  const remoteMap = (side === "positive" ? remote?.positive : remote?.negative) ?? {};
  const keyFn = side === "positive" ? positiveFieldKey : negativeFieldKey;
  const keys = new Set([
    ...Object.keys(localMap),
    ...Object.keys(remoteMap),
    ...Object.keys(timesOf(local))
      .filter((k) => k.startsWith(`${side}:`))
      .map((k) => k.slice(side.length + 1)),
    ...Object.keys(timesOf(remote))
      .filter((k) => k.startsWith(`${side}:`))
      .map((k) => k.slice(side.length + 1)),
  ]);
  const map: Record<string, number> = {};
  const times: Record<string, string> = {};
  for (const key of keys) {
    if (!key) continue;
    const fk = keyFn(key);
    const localHas = Object.prototype.hasOwnProperty.call(localMap, key);
    const remoteHas = Object.prototype.hasOwnProperty.call(remoteMap, key);
    const lf = fieldStamp(local, fk, localHas);
    const rf = fieldStamp(remote, fk, remoteHas);
    if (!lf && !rf && !localHas && !remoteHas) continue;
    const useRemote = rf >= lf;
    const winnerHas = useRemote ? remoteHas : localHas;
    const winnerVal = useRemote ? remoteMap[key] : localMap[key];
    const winnerTime = useRemote
      ? timesOf(remote)[fk] || (remoteHas ? remote?.updatedAt : "")
      : timesOf(local)[fk] || (localHas ? local?.updatedAt : "");
    if (winnerTime) times[fk] = winnerTime;
    if (winnerHas) {
      map[key] = typeof winnerVal === "number" && Number.isFinite(winnerVal) ? winnerVal : 0;
    } else {
      map[key] = 0;
    }
  }
  return { map, times };
}

function mergeGear(
  local: Assessment | undefined,
  remote: Assessment | undefined,
): { gear: GearState; times: Record<string, string> } {
  const tiles = ["FT", "B", "CB", "INJ"] as const;
  const localGear = local?.gear ?? {};
  const remoteGear = remote?.gear ?? {};
  const gear: GearState = {};
  const times: Record<string, string> = {};
  for (const tile of tiles) {
    const fk = gearFieldKey(tile);
    const localHas = Object.prototype.hasOwnProperty.call(localGear, tile);
    const remoteHas = Object.prototype.hasOwnProperty.call(remoteGear, tile);
    const lf = fieldStamp(local, fk, localHas);
    const rf = fieldStamp(remote, fk, remoteHas);
    if (!lf && !rf && !localHas && !remoteHas) continue;
    const useRemote = rf >= lf;
    const winnerHas = useRemote ? remoteHas : localHas;
    const winner = (useRemote ? remoteGear[tile] : localGear[tile]) ?? [];
    const winnerTime = useRemote
      ? timesOf(remote)[fk] || (remoteHas ? remote?.updatedAt : "")
      : timesOf(local)[fk] || (localHas ? local?.updatedAt : "");
    if (winnerTime) times[fk] = winnerTime;
    if (winnerHas) gear[tile] = [...winner];
    else gear[tile] = [];
  }
  return { gear, times };
}

function pickScalar<T>(
  local: Assessment | undefined,
  remote: Assessment | undefined,
  fieldKey: string,
  localValue: T,
  remoteValue: T,
  localHas: boolean,
  remoteHas: boolean,
): { value: T; time?: string } {
  const lf = fieldStamp(local, fieldKey, localHas);
  const rf = fieldStamp(remote, fieldKey, remoteHas);
  if (!localHas && !remoteHas && !lf && !rf) return { value: localValue };
  const useRemote = rf >= lf;
  const winnerTime = useRemote
    ? timesOf(remote)[fieldKey] || (remoteHas ? remote?.updatedAt : "")
    : timesOf(local)[fieldKey] || (localHas ? local?.updatedAt : "");
  return {
    value: (useRemote ? remoteValue : localValue) as T,
    time: winnerTime || undefined,
  };
}

function hasOwn(obj: object | undefined, key: string): boolean {
  return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
}

export function mergeAssessmentEntry(local: Assessment | undefined, remote: Assessment | undefined): Assessment {
  if (!local) return persistAssessmentForSync(remote as Assessment);
  if (!remote) return persistAssessmentForSync(local);
  const positive = mergeNumberMap(local, remote, "positive");
  const negative = mergeNumberMap(local, remote, "negative");
  const gear = mergeGear(local, remote);
  const wet = pickScalar(
    local,
    remote,
    "wet",
    local.wet ?? null,
    remote.wet ?? null,
    hasOwn(local, "wet"),
    hasOwn(remote, "wet"),
  );
  const defecation = pickScalar(
    local,
    remote,
    "defecation",
    local.defecation ?? null,
    remote.defecation ?? null,
    hasOwn(local, "defecation"),
    hasOwn(remote, "defecation"),
  );
  const urination = pickScalar(
    local,
    remote,
    "urinationObserved",
    local.urinationObserved ?? false,
    remote.urinationObserved ?? false,
    hasOwn(local, "urinationObserved"),
    hasOwn(remote, "urinationObserved"),
  );
  const fetlockTape = pickScalar(
    local,
    remote,
    "fetlockTape",
    local.fetlockTape ?? null,
    remote.fetlockTape ?? null,
    hasOwn(local, "fetlockTape"),
    hasOwn(remote, "fetlockTape"),
  );
  const notes = pickScalar(
    local,
    remote,
    "notes",
    local.notes ?? "",
    remote.notes ?? "",
    hasOwn(local, "notes"),
    hasOwn(remote, "notes"),
  );
  const remoteNewer = stamp(remote.updatedAt) >= stamp(local.updatedAt);
  const fieldUpdatedAt = {
    ...timesOf(local),
    ...timesOf(remote),
    ...positive.times,
    ...negative.times,
    ...gear.times,
  };
  if (wet.time) fieldUpdatedAt.wet = wet.time;
  if (defecation.time) fieldUpdatedAt.defecation = defecation.time;
  if (urination.time) fieldUpdatedAt.urinationObserved = urination.time;
  if (fetlockTape.time) fieldUpdatedAt.fetlockTape = fetlockTape.time;
  if (notes.time) fieldUpdatedAt.notes = notes.time;
  return persistAssessmentForSync({
    positive: positive.map,
    negative: negative.map,
    gear: gear.gear,
    wet: wet.value ?? null,
    defecation: defecation.value ?? null,
    urinationObserved: urination.value ?? false,
    fetlockTape: fetlockTape.value ?? null,
    notes: String(notes.value ?? ""),
    fieldUpdatedAt,
    updatedAt: remoteNewer ? remote.updatedAt : local.updatedAt,
  });
}

export { mergeBiasState } from "@/lib/race-day-bias/bias-merge";

export function mergeAssessments(
  local: Record<string, Assessment> | undefined,
  remote: Record<string, Assessment> | undefined,
): Record<string, Assessment> {
  const out: Record<string, Assessment> = { ...(local ?? {}) };
  for (const [key, incoming] of Object.entries(remote ?? {})) {
    out[key] = mergeAssessmentEntry(out[key], incoming);
  }
  return out;
}
