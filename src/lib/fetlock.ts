import type { FetlockHistoryStatus, FetlockLoc, FetlockPrev, FetlockTapeState, GearState, Runner } from "./types";

export const FETLOCK_LOCS = [1, 2, 3, 4] as const satisfies readonly FetlockLoc[];

function isFetlockLoc(n: number): n is FetlockLoc {
  return n === 1 || n === 2 || n === 3 || n === 4;
}

export function currentFetlockLocations(gear: GearState | undefined): FetlockLoc[] {
  const raw = gear?.FT ?? [];
  return [...new Set(raw.map(Number).filter(isFetlockLoc))].sort((a, b) => a - b);
}

export function fetlockPrevFromRunner(runner: Runner | null | undefined): FetlockPrev | undefined {
  if (!runner) return undefined;
  if (runner.fetlockPrevKnown === undefined) return undefined;
  return {
    known: runner.fetlockPrevKnown,
    locations: (runner.fetlockPrevLocations ?? []).filter(isFetlockLoc),
  };
}

export function parseFetlockPrev(raw: unknown): FetlockPrev | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim().toLowerCase();
  if (!value || value === "unknown") return { known: false, locations: [] };
  if (value === "none") return { known: true, locations: [] };
  const locations = [
    ...new Set(
      value
        .split(/[,|;\s]+/)
        .map((part) => Number(part))
        .filter(isFetlockLoc),
    ),
  ].sort((a, b) => a - b);
  return { known: true, locations };
}

export function encodeFetlockPrev(prev: FetlockPrev | undefined): string {
  if (!prev || !prev.known) return "unknown";
  if (!prev.locations.length) return "none";
  return prev.locations.join(",");
}

export function deriveFetlockTape(
  gear: GearState | undefined,
  prev: FetlockPrev | undefined,
): FetlockTapeState | undefined {
  const locations = currentFetlockLocations(gear);
  if (!locations.length) return undefined;
  const history = {} as FetlockTapeState["history"];
  for (const loc of locations) {
    if (!prev?.known) history[loc] = "unknown";
    else if (prev.locations.includes(loc)) history[loc] = "previously_taped";
    else history[loc] = "not_previously_taped";
  }
  return { locations, history };
}

export function fetlockHistoryStatusColor(status: FetlockHistoryStatus | undefined): string {
  return status === "previously_taped" ? "text-slate-600" : "text-red-600";
}

export function normalizeFetlockTapeFromStorage(raw: unknown): FetlockTapeState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const locationsRaw = (raw as { locations?: unknown }).locations;
  if (!Array.isArray(locationsRaw)) return undefined;
  const locations = [...new Set(locationsRaw.map(Number).filter(isFetlockLoc))].sort((a, b) => a - b);
  if (!locations.length) return undefined;
  const historyRaw = (raw as { history?: unknown }).history;
  const history = {} as FetlockTapeState["history"];
  for (const loc of locations) {
    const status =
      historyRaw && typeof historyRaw === "object"
        ? (historyRaw as Record<string, unknown>)[String(loc)]
        : undefined;
    if (status === "previously_taped" || status === "not_previously_taped" || status === "unknown") {
      history[loc] = status;
    } else {
      history[loc] = "unknown";
    }
  }
  return { locations, history };
}
