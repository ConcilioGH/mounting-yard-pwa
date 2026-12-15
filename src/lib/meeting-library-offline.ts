import type { Assessment } from "@/lib/types";
import type { MeetingLibraryEntry } from "@/lib/meeting-library-types";

export const MEETING_LIBRARY_CACHE_KEY = "mounting-yard-meeting-library-v1";
export const MEETING_LIBRARY_CACHE_LEGACY_KEY = "ipad-yard-library-cache-v3";
export const MEETING_CSV_CACHE_KEY = "mounting-yard-meeting-csvs-v1";
export const MEETING_ASSESSMENTS_ARCHIVE_KEY = "mounting-yard-assessments-by-meeting-v1";

export type CachedMeetingCsv = {
  meetingId: string;
  relativePath: string;
  fileName: string;
  label: string;
  text: string;
  downloadedAt: string;
};

type LibraryCacheFile = {
  meetings: MeetingLibraryEntry[];
  savedAt: string;
};

type CsvCacheFile = Record<string, CachedMeetingCsv>;

type AssessmentsArchiveFile = Record<
  string,
  {
    assessments: Record<string, Assessment>;
    savedAt: string;
  }
>;

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isLibraryEntry(value: unknown): value is MeetingLibraryEntry {
  if (!value || typeof value !== "object") return false;
  const row = value as MeetingLibraryEntry;
  return Boolean(
    String(row.meetingId || "").trim() &&
      String(row.relativePath || "").trim() &&
      String(row.fileName || "").trim(),
  );
}

export function loadCachedMeetingLibrary(): MeetingLibraryEntry[] {
  const current = readJson<LibraryCacheFile | MeetingLibraryEntry[]>(MEETING_LIBRARY_CACHE_KEY);
  if (Array.isArray(current)) {
    return current.filter(isLibraryEntry);
  }
  if (current?.meetings && Array.isArray(current.meetings)) {
    return current.meetings.filter(isLibraryEntry);
  }
  const legacy = readJson<MeetingLibraryEntry[]>(MEETING_LIBRARY_CACHE_LEGACY_KEY);
  if (Array.isArray(legacy) && legacy.length) {
    const meetings = legacy.filter(isLibraryEntry);
    if (meetings.length) saveCachedMeetingLibrary(meetings);
    return meetings;
  }
  return [];
}

export function saveCachedMeetingLibrary(meetings: MeetingLibraryEntry[]): boolean {
  const next = meetings.filter(isLibraryEntry);
  if (!next.length) return false;
  return writeJson(MEETING_LIBRARY_CACHE_KEY, {
    meetings: next,
    savedAt: new Date().toISOString(),
  } satisfies LibraryCacheFile);
}

/** Keep a valid catalog when the network returns nothing or fails. */
export function adoptNetworkMeetingLibrary(
  incoming: MeetingLibraryEntry[] | null | undefined,
): { meetings: MeetingLibraryEntry[]; replaced: boolean } {
  const cached = loadCachedMeetingLibrary();
  const next = Array.isArray(incoming) ? incoming.filter(isLibraryEntry) : [];
  if (!next.length) {
    return { meetings: cached, replaced: false };
  }
  saveCachedMeetingLibrary(next);
  return { meetings: next, replaced: true };
}

function loadCsvCache(): CsvCacheFile {
  return readJson<CsvCacheFile>(MEETING_CSV_CACHE_KEY) ?? {};
}

export function listDownloadedMeetingIds(): string[] {
  return Object.keys(loadCsvCache()).filter((id) => loadCsvCache()[id]?.text?.trim());
}

export function isMeetingDownloaded(meetingId: string): boolean {
  const id = meetingId.trim();
  if (!id) return false;
  return Boolean(loadCsvCache()[id]?.text?.trim());
}

export function saveMeetingCsv(entry: MeetingLibraryEntry, text: string): boolean {
  const meetingId = entry.meetingId.trim();
  const csv = text.trim();
  if (!meetingId || !csv) return false;
  const cache = loadCsvCache();
  cache[meetingId] = {
    meetingId,
    relativePath: entry.relativePath,
    fileName: entry.fileName,
    label: entry.label || entry.trackLabel || meetingId,
    text: csv,
    downloadedAt: new Date().toISOString(),
  };
  return writeJson(MEETING_CSV_CACHE_KEY, cache);
}

export function loadMeetingCsv(meetingId: string): CachedMeetingCsv | null {
  const id = meetingId.trim();
  if (!id) return null;
  const row = loadCsvCache()[id];
  if (!row?.text?.trim()) return null;
  return row;
}

export function loadMeetingCsvByPath(relativePath: string): CachedMeetingCsv | null {
  const path = relativePath.trim();
  if (!path) return null;
  return (
    Object.values(loadCsvCache()).find((row) => row.relativePath === path && row.text?.trim()) ?? null
  );
}

export function saveAssessmentsArchive(
  meetingId: string,
  assessments: Record<string, Assessment>,
): boolean {
  const id = meetingId.trim();
  if (!id) return false;
  const all = readJson<AssessmentsArchiveFile>(MEETING_ASSESSMENTS_ARCHIVE_KEY) ?? {};
  all[id] = {
    assessments: assessments ?? {},
    savedAt: new Date().toISOString(),
  };
  return writeJson(MEETING_ASSESSMENTS_ARCHIVE_KEY, all);
}

export function loadAssessmentsArchive(meetingId: string): Record<string, Assessment> | null {
  const id = meetingId.trim();
  if (!id) return null;
  const all = readJson<AssessmentsArchiveFile>(MEETING_ASSESSMENTS_ARCHIVE_KEY);
  const row = all?.[id];
  if (!row || typeof row.assessments !== "object" || !row.assessments) return null;
  return row.assessments;
}

export function isNavigatorOnline(): boolean {
  try {
    if (typeof navigator === "undefined") return true;
    return navigator.onLine !== false;
  } catch {
    return true;
  }
}

export type MeetingLibraryRefreshResult = {
  meetings: MeetingLibraryEntry[];
  fromNetwork: boolean;
  error?: string;
};

export async function refreshMeetingLibraryCatalog(
  fetchImpl: typeof fetch = fetch,
): Promise<MeetingLibraryRefreshResult> {
  const cached = loadCachedMeetingLibrary();
  try {
    const response = await fetchImpl(`/api/meeting-library?refresh=${Date.now()}`, {
      cache: "no-store",
    });
    const payload = (await response.json()) as {
      ok?: boolean;
      meetings?: MeetingLibraryEntry[];
      error?: string;
    };
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || "Meeting list is unavailable.");
    }
    const adopted = adoptNetworkMeetingLibrary(payload.meetings);
    if (!adopted.replaced && cached.length) {
      return {
        meetings: cached,
        fromNetwork: false,
        error: "Could not refresh meetings — showing saved list.",
      };
    }
    return { meetings: adopted.meetings, fromNetwork: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Meeting list is unavailable.";
    if (cached.length) {
      return {
        meetings: cached,
        fromNetwork: false,
        error: `${message} Showing saved list.`,
      };
    }
    return { meetings: [], fromNetwork: false, error: message };
  }
}

export async function downloadMeetingCsv(
  entry: MeetingLibraryEntry,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const cached = loadMeetingCsv(entry.meetingId) || loadMeetingCsvByPath(entry.relativePath);
  const online = isNavigatorOnline();
  if (!online) {
    if (cached?.text) return cached.text;
    throw new Error("This meeting is not saved for offline use.");
  }
  try {
    const response = await fetchImpl(
      `/api/meeting-library?path=${encodeURIComponent(entry.relativePath)}&refresh=${Date.now()}`,
      { cache: "no-store" },
    );
    if (!response.ok) throw new Error("That meeting could not be loaded.");
    const text = await response.text();
    if (!text.trim()) throw new Error("That meeting could not be loaded.");
    saveMeetingCsv(entry, text);
    return text;
  } catch (error) {
    if (cached?.text) return cached.text;
    throw error instanceof Error ? error : new Error("That meeting could not be loaded.");
  }
}

export async function prepareMeetingsForOffline(
  entries: MeetingLibraryEntry[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ saved: string[]; failed: Array<{ meetingId: string; error: string }> }> {
  const saved: string[] = [];
  const failed: Array<{ meetingId: string; error: string }> = [];
  for (const entry of entries) {
    try {
      await downloadMeetingCsv(entry, fetchImpl);
      saved.push(entry.meetingId);
    } catch (error) {
      failed.push({
        meetingId: entry.meetingId,
        error: error instanceof Error ? error.message : "Download failed.",
      });
    }
  }
  return { saved, failed };
}
