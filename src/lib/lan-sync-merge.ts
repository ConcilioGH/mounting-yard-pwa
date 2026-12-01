import type { FinisherSlot, RaceBiasEntry, RaceDayBiasState } from "./race-day-bias/types";
import type { ResultedSpMeetingState, ResultedSpRaceState } from "./resulted-sp/types";

function mergeSlot(local: FinisherSlot, remote: FinisherSlot | undefined): FinisherSlot {
  const incoming = remote ?? { positionCode: "", sp: "" };
  return {
    positionCode: local.positionCode.trim() || incoming.positionCode,
    sp: local.sp.trim() || incoming.sp,
  };
}

export function mergeBiasState(local: RaceDayBiasState, remote: RaceDayBiasState): RaceDayBiasState {
  const remoteByRace = new Map(remote.races.map((race) => [race.raceNo, race]));
  const seen = new Set<string>();
  const races: RaceBiasEntry[] = local.races.map((race) => {
    seen.add(race.raceNo);
    const other = remoteByRace.get(race.raceNo);
    if (!other) return race;
    return {
      ...race,
      first: mergeSlot(race.first, other.first),
      second: mergeSlot(race.second, other.second),
      third: mergeSlot(race.third, other.third),
      fourth: mergeSlot(race.fourth, other.fourth),
    };
  });
  for (const race of remote.races) {
    if (seen.has(race.raceNo)) continue;
    races.push(race);
  }
  races.sort((a, b) => a.raceNo.localeCompare(b.raceNo, undefined, { numeric: true }));
  const localTime = Date.parse(local.updatedAt || "") || 0;
  const remoteTime = Date.parse(remote.updatedAt || "") || 0;
  return {
    ...local,
    meetingLabel: local.meetingLabel.trim() || remote.meetingLabel,
    races,
    updatedAt: new Date(Math.max(localTime, remoteTime) || Date.now()).toISOString(),
  };
}

function newerRace(local: ResultedSpRaceState | undefined, remote: ResultedSpRaceState): ResultedSpRaceState {
  if (!local) return remote;
  if (local.status !== "imported" && remote.status === "imported") return remote;
  if (remote.status !== "imported") return local;
  const localAt = Date.parse(local.importedAt || local.lastCheckedAt || "") || 0;
  const remoteAt = Date.parse(remote.importedAt || remote.lastCheckedAt || "") || 0;
  return remoteAt > localAt ? remote : local;
}

export function mergeResultedSpState(
  local: ResultedSpMeetingState,
  remote: ResultedSpMeetingState,
): ResultedSpMeetingState {
  const races = { ...local.races };
  for (const [raceNo, remoteRace] of Object.entries(remote.races)) {
    races[raceNo] = newerRace(races[raceNo], remoteRace);
  }
  const localTime = Date.parse(local.updatedAt || "") || 0;
  const remoteTime = Date.parse(remote.updatedAt || "") || 0;
  return {
    ...local,
    resultsUrl: local.resultsUrl || remote.resultsUrl,
    races,
    updatedAt: new Date(Math.max(localTime, remoteTime) || Date.now()).toISOString(),
  };
}
