"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  isMeetingDownloaded,
  isNavigatorOnline,
  loadCachedMeetingLibrary,
  prepareMeetingsForOffline,
  refreshMeetingLibraryCatalog,
} from "@/lib/meeting-library-offline";
import type { MeetingLibraryEntry } from "@/lib/meeting-library-types";
import { cn } from "@/lib/utils";

type Props = {
  open: boolean;
  onClose: () => void;
  currentMeetingId?: string;
  appearance?: "light" | "dark";
  loadingPath?: string | null;
  onSelect: (meeting: MeetingLibraryEntry) => Promise<void>;
};

export function MeetingLibrarySelector({
  open,
  onClose,
  currentMeetingId,
  appearance = "light",
  loadingPath,
  onSelect,
}: Props) {
  const dark = appearance === "dark";
  const [meetings, setMeetings] = useState<MeetingLibraryEntry[]>([]);
  const [downloadedIds, setDownloadedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [checking, setChecking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const refreshDownloaded = () => {
    setDownloadedIds(meetings.filter((meeting) => isMeetingDownloaded(meeting.meetingId)).map((m) => m.meetingId));
  };

  const showCached = () => {
    const cached = loadCachedMeetingLibrary();
    setMeetings(cached);
    setDownloadedIds(cached.filter((meeting) => isMeetingDownloaded(meeting.meetingId)).map((m) => m.meetingId));
    if (cached.length) {
      setStatus(
        isNavigatorOnline()
          ? `${cached.length} meetings available`
          : `${cached.length} meetings available · saved on this device`,
      );
    }
    return cached;
  };

  const refreshFromNetwork = async () => {
    if (!isNavigatorOnline()) {
      const cached = showCached();
      setError(cached.length ? null : "Offline — no saved meeting list on this device yet.");
      if (cached.length) setStatus(`${cached.length} meetings available · offline`);
      return;
    }
    setChecking(true);
    const result = await refreshMeetingLibraryCatalog();
    setMeetings(result.meetings);
    setDownloadedIds(
      result.meetings.filter((meeting) => isMeetingDownloaded(meeting.meetingId)).map((m) => m.meetingId),
    );
    setError(result.fromNetwork ? null : result.error ?? null);
    setStatus(
      result.meetings.length
        ? `${result.meetings.length} meetings available${result.fromNetwork ? "" : " · saved list"}`
        : "No published meetings are available.",
    );
    setChecking(false);
  };

  useEffect(() => {
    if (!open) return;
    showCached();
    void refreshFromNetwork();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    refreshDownloaded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetings]);

  const selectedEntries = useMemo(
    () => meetings.filter((meeting) => selectedIds[meeting.meetingId]),
    [meetings, selectedIds],
  );

  if (!open) return null;

  const busy = loadingPath !== null || preparing;

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center p-4",
        dark ? "bg-slate-950/70" : "bg-slate-950/60",
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="meeting-selector-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={cn(
          "flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl shadow-2xl",
          dark ? "border border-slate-800 bg-slate-950" : "bg-white",
        )}
      >
        <div className={cn("flex items-center justify-between gap-3 border-b p-5", dark ? "border-slate-800" : "border-slate-200")}>
          <div>
            <h2
              id="meeting-selector-title"
              className={cn("text-2xl font-bold", dark ? "text-slate-50" : "text-slate-900")}
            >
              Select meeting
            </h2>
            <p className={cn("mt-1 text-base", dark ? "text-slate-400" : "text-slate-600")}>
              Saved meetings stay available offline. Refresh uses the internet when it is available.
            </p>
          </div>
          <Button variant="outline" className="rounded-2xl" onClick={onClose}>
            Close
          </Button>
        </div>
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3",
            dark ? "border-slate-800" : "border-slate-200",
          )}
        >
          <span className={cn("text-sm font-medium", dark ? "text-slate-300" : "text-slate-600")}>
            {checking && !meetings.length ? "Checking meetings…" : status || `${meetings.length} meetings available`}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="rounded-2xl"
              disabled={busy || checking}
              onClick={() => void refreshFromNetwork()}
            >
              Refresh
            </Button>
            <Button
              className="rounded-2xl"
              disabled={busy || !selectedEntries.length}
              onClick={() => {
                void (async () => {
                  setPreparing(true);
                  setError(null);
                  const result = await prepareMeetingsForOffline(selectedEntries);
                  refreshDownloaded();
                  setPreparing(false);
                  if (result.failed.length) {
                    setError(
                      `Saved ${result.saved.length}. Could not save: ${result.failed.map((row) => row.meetingId).join(", ")}`,
                    );
                  } else {
                    setStatus(`Saved ${result.saved.length} meeting${result.saved.length === 1 ? "" : "s"} for offline use.`);
                  }
                })();
              }}
            >
              {preparing ? "Saving…" : "Save selected for offline"}
            </Button>
          </div>
        </div>
        <div className="overflow-y-auto p-3">
          {error && (
            <div
              className={cn(
                "mb-3 rounded-2xl border px-4 py-3",
                dark
                  ? "border-amber-700/60 bg-amber-950/40 text-amber-100"
                  : "border-amber-200 bg-amber-50 text-amber-950",
              )}
            >
              {error}
            </div>
          )}
          {!checking && meetings.length === 0 && !error && (
            <p className={cn("p-4 text-center", dark ? "text-slate-400" : "text-slate-600")}>
              No published meetings are available.
            </p>
          )}
          <div className="grid gap-2">
            {meetings.map((meeting) => {
              const current = meeting.meetingId === currentMeetingId;
              const loading = loadingPath === meeting.relativePath;
              const offlineReady = downloadedIds.includes(meeting.meetingId);
              return (
                <div
                  key={meeting.id}
                  className={cn(
                    "flex items-stretch gap-2 rounded-2xl border px-3 py-2",
                    current
                      ? dark
                        ? "border-cyan-500 bg-cyan-950/40"
                        : "border-cyan-500 bg-cyan-50"
                      : dark
                        ? "border-slate-800 bg-slate-900"
                        : "border-slate-200 bg-white",
                    busy && !loading && "opacity-50",
                  )}
                >
                  <label className="flex items-center px-1">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      checked={Boolean(selectedIds[meeting.meetingId])}
                      disabled={busy}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelectedIds((prev) => ({ ...prev, [meeting.meetingId]: checked }));
                      }}
                      aria-label={`Select ${meeting.trackLabel} for offline`}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    className="min-h-[64px] flex-1 rounded-xl px-2 py-2 text-left"
                    onClick={() => void onSelect(meeting)}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span>
                        <span className={cn("block text-lg font-semibold", dark ? "text-slate-50" : "text-slate-900")}>
                          {meeting.trackLabel}
                        </span>
                        <span className={cn("block text-sm", dark ? "text-slate-400" : "text-slate-600")}>
                          {meeting.date}
                        </span>
                      </span>
                      <span className="flex flex-col items-end gap-1">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-bold",
                            offlineReady
                              ? dark
                                ? "bg-emerald-900/70 text-emerald-200"
                                : "bg-emerald-100 text-emerald-800"
                              : dark
                                ? "bg-slate-800 text-slate-400"
                                : "bg-slate-100 text-slate-500",
                          )}
                        >
                          {offlineReady ? "Available offline" : "Online only"}
                        </span>
                        <span className={cn("text-sm font-bold", dark ? "text-cyan-300" : "text-cyan-700")}>
                          {loading ? "Loading…" : current ? "Current" : "Select"}
                        </span>
                      </span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
