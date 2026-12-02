import type { FinisherSlot, RaceBiasEntry, RaceDayBiasState } from "@/lib/race-day-bias/types";

function stamp(value: unknown): number {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

function text(value: unknown): string {
  return String(value ?? "").trim();
}

function pickIndependentField(
  localValue: string,
  remoteValue: string,
  localAt: unknown,
  remoteAt: unknown,
): { value: string; time: string } {
  const lt = stamp(localAt);
  const rt = stamp(remoteAt);
  if (rt !== lt) {
    const useRemote = rt > lt;
    return {
      value: useRemote ? remoteValue : localValue,
      time: String((useRemote ? remoteAt : localAt) || ""),
    };
  }
  return {
    value: localValue || remoteValue,
    time: String(localAt || remoteAt || ""),
  };
}

function positionStamp(slot: FinisherSlot | undefined): string {
  if (!slot) return "";
  return slot.positionCodeUpdatedAt || (text(slot.positionCode) ? slot.updatedAt || "" : "");
}

function spStamp(slot: FinisherSlot | undefined): string {
  if (!slot) return "";
  return slot.spUpdatedAt || (text(slot.sp) ? slot.updatedAt || "" : "");
}

export function mergeBiasSlot(local: FinisherSlot | undefined, remote: FinisherSlot | undefined): FinisherSlot {
  const left = local ?? { positionCode: "", sp: "" };
  const right = remote ?? { positionCode: "", sp: "" };
  const position = pickIndependentField(
    text(left.positionCode),
    text(right.positionCode),
    positionStamp(left),
    positionStamp(right),
  );
  const sp = pickIndependentField(text(left.sp), text(right.sp), spStamp(left), spStamp(right));
  const updatedAt =
    stamp(left.updatedAt) >= stamp(right.updatedAt) ? left.updatedAt || sp.time || position.time : right.updatedAt || sp.time || position.time;
  const slot: FinisherSlot = {
    positionCode: position.value,
    sp: sp.value,
  };
  if (position.time) slot.positionCodeUpdatedAt = position.time;
  if (sp.time) slot.spUpdatedAt = sp.time;
  if (updatedAt) slot.updatedAt = updatedAt;
  return slot;
}

export function mergeBiasRace(local: RaceBiasEntry | undefined, remote: RaceBiasEntry | undefined): RaceBiasEntry {
  if (!local) return remote as RaceBiasEntry;
  if (!remote) return local;
  return {
    ...local,
    ...remote,
    raceNo: local.raceNo || remote.raceNo,
    first: mergeBiasSlot(local.first, remote.first),
    second: mergeBiasSlot(local.second, remote.second),
    third: mergeBiasSlot(local.third, remote.third),
    fourth: mergeBiasSlot(local.fourth, remote.fourth),
    updatedAt: stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote.updatedAt : local.updatedAt,
  };
}

export function mergeBiasState(
  local: RaceDayBiasState | null | undefined,
  remote: RaceDayBiasState | null | undefined,
): RaceDayBiasState | null {
  if (!local) return remote ?? null;
  if (!remote) return local;
  const byNo = new Map<string, RaceBiasEntry>();
  for (const race of local.races || []) byNo.set(String(race.raceNo), race);
  for (const race of remote.races || []) {
    const key = String(race.raceNo);
    byNo.set(key, mergeBiasRace(byNo.get(key), race));
  }
  const races = [...byNo.values()].sort((a, b) =>
    String(a.raceNo).localeCompare(String(b.raceNo), undefined, { numeric: true }),
  );
  const updatedAt = stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote.updatedAt : local.updatedAt;
  return { ...local, ...remote, races, updatedAt };
}

export function biasStatesEqual(a: RaceDayBiasState | null | undefined, b: RaceDayBiasState | null | undefined): boolean {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}
