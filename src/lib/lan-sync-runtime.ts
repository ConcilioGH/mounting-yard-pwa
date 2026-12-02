"use client";

import type { Assessment } from "@/lib/types";
import type { MeetingManifest } from "@/lib/meeting-coordination";
import { loadMeetingManifest } from "@/lib/meeting-coordination";
import type { RaceDayBiasState } from "@/lib/race-day-bias/types";
import type { ResultedSpMeetingState } from "@/lib/resulted-sp/types";
import {
  loadLanSyncConfig,
  pullLiveDoc,
  pushLiveDoc,
  type LanLiveDoc,
} from "@/lib/lan-sync-client";
import { persistAssessmentForSync } from "@/lib/assessment-field-times";

export const LAN_SYNC_STATUS_EVENT = "yard-lan-sync-status";

export type LanSyncUiPhase = "off" | "connected" | "pending" | "syncing" | "error";

export type LanSyncUiStatus = {
  phase: LanSyncUiPhase;
  hostname?: string;
  error?: string;
  lastOkAt?: string;
  pending: boolean;
  meetingId?: string;
};

type LiveListener = {
  onAssessments?: (assessments: Record<string, Assessment>, meta: { meetingId: string; revision: number }) => void;
  onBias?: (bias: RaceDayBiasState, meta: { meetingId: string; revision: number }) => void;
  onResultedSp?: (sp: ResultedSpMeetingState, meta: { meetingId: string; revision: number }) => void;
};

const DEVICE_KEY = "yard-lan-device-id";
const POLL_MS = 1500;
const POLL_ERROR_MAX_MS = 12_000;

function log(stage: string, detail?: Record<string, unknown>) {
  if (detail) console.info("[lan-sync]", stage, detail);
  else console.info("[lan-sync]", stage);
}

function deviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY)?.trim();
    if (existing) return existing;
    const created = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return "unknown-device";
  }
}

function snapshotEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

const listeners = new Set<LiveListener>();
let pollTimer: number | null = null;
let inFlight = false;
let pollDelayMs = POLL_MS;
let biasRemoteApplySuppressed = false;
let lastAppliedBiasJson = "";
let revision = 0;
let pendingGeneration = 0;
let ackedGeneration = 0;
let pendingAssessments: Record<string, Assessment> | null = null;
let pendingBias: RaceDayBiasState | null = null;
let pendingSp: ResultedSpMeetingState | null = null;
let lastStatus: LanSyncUiStatus = { phase: "off", pending: false };
let hostname: string | undefined;
let lastOkAt: string | undefined;

export function setBiasRemoteApplySuppressed(suppressed: boolean) {
  biasRemoteApplySuppressed = suppressed;
}

function schedulePoll() {
  if (typeof window === "undefined") return;
  if (pollTimer != null) window.clearInterval(pollTimer);
  pollTimer = window.setInterval(() => {
    void tick();
  }, pollDelayMs);
}

function noteSyncOk() {
  if (pollDelayMs === POLL_MS) return;
  pollDelayMs = POLL_MS;
  schedulePoll();
}

function noteSyncError() {
  pollDelayMs = Math.min(POLL_ERROR_MAX_MS, pollDelayMs === POLL_MS ? POLL_MS * 2 : pollDelayMs * 2);
  schedulePoll();
}

function emitStatus(partial: Partial<LanSyncUiStatus>) {
  lastStatus = { ...lastStatus, hostname, lastOkAt, ...partial };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LAN_SYNC_STATUS_EVENT, { detail: lastStatus }));
  }
}

function applyDoc(doc: LanLiveDoc, source: "push" | "pull") {
  const meetingId = String(doc.meetingId || "").trim();
  revision = Number(doc.revision || 0);
  if (source === "pull" && revision <= 0) {
    log("apply-skip-empty-hub", { meetingId });
    return;
  }
  log("apply-doc", {
    source,
    meetingId,
    revision,
    assessmentKeys: Object.keys(doc.assessments || {}).length,
    hasBias: Boolean(doc.bias),
    hasSp: Boolean(doc.resultedSp),
  });
  const meta = { meetingId, revision };
  if (doc.assessments && typeof doc.assessments === "object") {
    const assessments = doc.assessments as Record<string, Assessment>;
    for (const listener of listeners) listener.onAssessments?.(assessments, meta);
  }
  if (doc.bias && typeof doc.bias === "object") {
    if (biasRemoteApplySuppressed) {
      log("bias-apply-deferred-editing", { meetingId, revision });
    } else {
      const bias = doc.bias as RaceDayBiasState;
      const serialized = JSON.stringify(bias);
      if (serialized !== lastAppliedBiasJson) {
        lastAppliedBiasJson = serialized;
        for (const listener of listeners) listener.onBias?.(bias, meta);
      }
    }
  }
  if (doc.resultedSp && typeof doc.resultedSp === "object") {
    const sp = doc.resultedSp as ResultedSpMeetingState;
    for (const listener of listeners) listener.onResultedSp?.(sp, meta);
  }
}

async function tick() {
  if (inFlight) return;
  const config = loadLanSyncConfig();
  const manifest: MeetingManifest | null = loadMeetingManifest();
  const folder = manifest?.meetingFolderPath?.trim() ?? "";
  const meetingId = manifest?.meetingId?.trim() ?? "";
  if (!config || !folder || !meetingId) {
    emitStatus({ phase: "off", pending: false, meetingId: meetingId || undefined, error: undefined });
    return;
  }

  inFlight = true;
  const pending = pendingGeneration > ackedGeneration;
  try {
    if (pending) {
      emitStatus({ phase: "syncing", pending: true, meetingId });
      log("queue-flush", {
        meetingId,
        generation: pendingGeneration,
        assessmentKeys: pendingAssessments ? Object.keys(pendingAssessments).length : 0,
      });
      const gen = pendingGeneration;
      const result = await pushLiveDoc({
        folderPath: folder,
        meetingId,
        deviceId: deviceId(),
        assessments: pendingAssessments ?? undefined,
        bias: pendingBias ?? undefined,
        resultedSp: pendingSp ?? undefined,
        config,
      });
      if (!result.ok) {
        noteSyncError();
        emitStatus({ phase: "error", pending: true, meetingId, error: result.error });
        return;
      }
      noteSyncOk();
      if (result.doc) applyDoc(result.doc, "push");
      if (gen === pendingGeneration) ackedGeneration = gen;
      lastOkAt = new Date().toISOString();
      hostname = hostname;
      emitStatus({
        phase: pendingGeneration > ackedGeneration ? "pending" : "connected",
        pending: pendingGeneration > ackedGeneration,
        meetingId,
        error: undefined,
        lastOkAt,
      });
      return;
    }

    emitStatus({
      phase: lastStatus.phase === "error" ? "error" : "connected",
      pending: false,
      meetingId,
    });
    const pulled = await pullLiveDoc({ folderPath: folder, revision, config });
    if (!pulled.ok) {
      noteSyncError();
      emitStatus({ phase: "error", pending: false, meetingId, error: pulled.error });
      return;
    }
    noteSyncOk();
    if (pulled.unchanged) {
      lastOkAt = lastOkAt ?? new Date().toISOString();
      emitStatus({ phase: "connected", pending: false, meetingId, error: undefined, lastOkAt });
      return;
    }
    if (pulled.doc) applyDoc(pulled.doc, "pull");
    lastOkAt = new Date().toISOString();
    emitStatus({ phase: "connected", pending: false, meetingId, error: undefined, lastOkAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    log("tick-failed", { error: message });
    noteSyncError();
    emitStatus({ phase: "error", pending, meetingId, error: message });
  } finally {
    inFlight = false;
  }
}

function ensurePolling() {
  if (typeof window === "undefined") return;
  if (pollTimer != null) return;
  log("poll-start", { intervalMs: pollDelayMs, deviceId: deviceId() });
  void tick();
  schedulePoll();
}

export function startLanLiveSync() {
  ensurePolling();
  void tick();
}

export function subscribeLanLiveSync(listener: LiveListener): () => void {
  listeners.add(listener);
  ensurePolling();
  return () => {
    listeners.delete(listener);
  };
}

export function getLanSyncUiStatus(): LanSyncUiStatus {
  return lastStatus;
}

export function queueLanAssessments(assessments: Record<string, Assessment>) {
  pendingAssessments = Object.fromEntries(
    Object.entries(assessments).map(([key, value]) => [key, persistAssessmentForSync(value)]),
  );
  pendingGeneration += 1;
  log("idb-queued", {
    keys: Object.keys(assessments).length,
    generation: pendingGeneration,
    sample: Object.entries(assessments)
      .slice(0, 3)
      .map(([key, value]) => ({ key, updatedAt: value.updatedAt, pos: value.positive })),
  });
  emitStatus({ phase: "pending", pending: true, meetingId: loadMeetingManifest()?.meetingId });
  ensurePolling();
  void tick();
}

export function queueLanBias(bias: RaceDayBiasState) {
  pendingBias = bias;
  pendingGeneration += 1;
  log("bias-queued", { races: bias.races.length, updatedAt: bias.updatedAt, generation: pendingGeneration });
  emitStatus({ phase: "pending", pending: true, meetingId: loadMeetingManifest()?.meetingId });
  ensurePolling();
  void tick();
}

export function queueLanResultedSp(sp: ResultedSpMeetingState) {
  pendingSp = sp;
  pendingGeneration += 1;
  log("sp-queued", { meetingId: sp.meetingId, races: Object.keys(sp.races).length, generation: pendingGeneration });
  emitStatus({ phase: "pending", pending: true, meetingId: sp.meetingId });
  ensurePolling();
  void tick();
}

export function assessmentsSnapshotEqual(
  local: Record<string, Assessment>,
  remote: Record<string, Assessment>,
): boolean {
  return snapshotEqual(local, remote);
}
