export { mergeBiasState } from "@/lib/race-day-bias/bias-merge";
import type { ResultedSpMeetingState, ResultedSpRaceState } from "./resulted-sp/types";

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
