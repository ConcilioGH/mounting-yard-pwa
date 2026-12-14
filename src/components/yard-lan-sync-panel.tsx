"use client";

import { useEffect, useState } from "react";
import {
  clearLanSyncConfig,
  lanSyncHealth,
  loadLanSyncConfig,
  normalizeLanSyncUrl,
  saveLanSyncConfig,
  type LanSyncConfig,
} from "@/lib/lan-sync-client";
import {
  getLanSyncUiStatus,
  LAN_SYNC_STATUS_EVENT,
  startLanLiveSync,
  stopLanLiveSync,
  type LanSyncUiPhase,
  type LanSyncUiStatus,
} from "@/lib/lan-sync-runtime";
import { cn } from "@/lib/utils";

type Props = {
  lastPush?: string;
  appearance?: "light" | "dark";
};

function labelFor(status: LanSyncUiStatus, hostname: string): string {
  if (status.phase === "off" && !loadLanSyncConfig()) return "Laptop sync off";
  if (status.phase === "pending") return "Laptop pending…";
  if (status.phase === "syncing") return "Laptop syncing…";
  if (status.phase === "error") return status.error ? `Laptop sync failed: ${status.error}` : "Laptop sync failed";
  if (hostname) return `Laptop ${hostname}`;
  if (status.phase === "connected") return "Laptop connected";
  return "Laptop sync off";
}

function chipTone(phase: LanSyncUiPhase, appearance: "light" | "dark"): string {
  const dark = appearance === "dark";
  if (phase === "connected") {
    return dark
      ? "border-emerald-700 bg-emerald-950 text-emerald-100"
      : "border-emerald-300 bg-emerald-50 text-emerald-900";
  }
  if (phase === "pending" || phase === "syncing") {
    return dark
      ? "border-amber-700 bg-amber-950 text-amber-100"
      : "border-amber-300 bg-amber-50 text-amber-950";
  }
  if (phase === "error") {
    return dark
      ? "border-red-700 bg-red-950 text-red-100"
      : "border-red-300 bg-red-50 text-red-800";
  }
  return dark
    ? "border-slate-700 bg-slate-900 text-slate-200"
    : "border-slate-200 bg-white text-slate-700";
}

export function YardLanSyncPanel({ lastPush, appearance = "light" }: Props) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [hostname, setHostname] = useState("");
  const [syncStatus, setSyncStatus] = useState<LanSyncUiStatus>(getLanSyncUiStatus());
  const [busy, setBusy] = useState(false);

  const applyConfig = (config: LanSyncConfig | null) => {
    setUrl(config?.url ?? "");
    setToken(config?.token ?? "");
  };

  useEffect(() => {
    applyConfig(loadLanSyncConfig());
  }, []);

  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<LanSyncUiStatus>).detail;
      if (detail) setSyncStatus(detail);
    };
    window.addEventListener(LAN_SYNC_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(LAN_SYNC_STATUS_EVENT, onStatus);
  }, []);

  useEffect(() => {
    const config = loadLanSyncConfig();
    if (!config) {
      setHostname("");
      return;
    }
    let cancelled = false;
    void lanSyncHealth(config).then((health) => {
      if (cancelled) return;
      if (health.ok) setHostname(health.hostname || "");
    });
    return () => {
      cancelled = true;
    };
  }, [open, lastPush]);

  const saveAndTest = async () => {
    const config = { url: normalizeLanSyncUrl(url), token: token.trim() };
    if (!config.url || !config.token) {
      clearLanSyncConfig();
      stopLanLiveSync();
      setHostname("");
      setSyncStatus({ phase: "off", pending: false });
      return;
    }
    saveLanSyncConfig(config);
    setBusy(true);
    const health = await lanSyncHealth(config);
    setBusy(false);
    if (health.ok) {
      setHostname(health.hostname || "");
      startLanLiveSync();
    } else {
      setHostname("");
      setSyncStatus({ phase: "error", pending: false, error: health.error || "Laptop unreachable" });
    }
  };

  const phase: LanSyncUiPhase =
    syncStatus.phase === "connected" && !hostname && loadLanSyncConfig() ? "connected" : syncStatus.phase;
  const statusText = labelFor(syncStatus, hostname);

  return (
    <>
      <button
        type="button"
        className={cn(
          "yard-lan-sync-chip rounded-2xl border px-3 py-2 text-left text-sm font-semibold",
          chipTone(phase, appearance),
        )}
        onClick={() => setOpen(true)}
      >
        {statusText}
        {lastPush ? <span className="mt-0.5 block text-xs font-medium opacity-80">{lastPush}</span> : null}
        {syncStatus.lastOkAt && phase === "connected" ? (
          <span className="mt-0.5 block text-xs font-medium opacity-80">
            Synced {new Date(syncStatus.lastOkAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        ) : null}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lan-sync-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section className="w-full max-w-lg space-y-4 rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="lan-sync-title" className="text-2xl font-bold">
                  Laptop
                </h2>
                <p className="mt-1 text-base text-slate-600">
                  Paste the URL and token printed by <code className="font-mono">npm run sync</code>.
                </p>
              </div>
              <button
                type="button"
                className="rounded-2xl border border-slate-200 px-3 py-2 font-semibold"
                onClick={() => setOpen(false)}
              >
                Close
              </button>
            </div>
            <label className="block space-y-1 text-sm font-semibold text-slate-700">
              URL
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://192.168.1.14:8787"
                className="w-full rounded-2xl border border-slate-300 px-3 py-3 text-base font-normal"
              />
            </label>
            <label className="block space-y-1 text-sm font-semibold text-slate-700">
              Token
              <input
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="from the laptop console"
                className="w-full rounded-2xl border border-slate-300 px-3 py-3 text-base font-normal"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                className="rounded-2xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50"
                onClick={() => void saveAndTest()}
              >
                {busy ? "Testing…" : "Save and test"}
              </button>
              <button
                type="button"
                className="rounded-2xl border border-slate-200 px-4 py-3 font-semibold"
                onClick={() => {
                  clearLanSyncConfig();
                  stopLanLiveSync();
                  applyConfig(null);
                  setHostname("");
                  setSyncStatus({ phase: "off", pending: false });
                }}
              >
                Clear
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
