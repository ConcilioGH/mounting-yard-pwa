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
const PENDING_STORE_KEY_V1 = "yard-lan-sync-pending";
const PENDING_STORE_KEY = "yard-lan-sync-pending-v2";
const ACK_STORE_KEY_V1 = "yard-lan-sync-ack";
const ACK_STORE_KEY = "yard-lan-sync-ack-v2";
const DEVICE_KEY = "yard-lan-device-id";
const POLL_MS = 1500;
const POLL_ERROR_MAX_MS = 12_000;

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

type PendingEntry = {
  meetingId: string;
  folderPath: string;
  generation: number;
  ackedGeneration: number;
  assessments?: Record<string, Assessment> | null;
  bias?: RaceDayBiasState | null;
  resultedSp?: ResultedSpMeetingState | null;
};

type PendingFileV2 = {
  version: 2;
  meetings: Record<string, PendingEntry>;
};

type AckEntry = {
  meetingId: string;
  revision: number;
  assessments?: string;
  bias?: string;
  resultedSp?: string;
};

type AckFileV2 = {
  version: 2;
  meetings: Record<string, AckEntry>;
};

function log(stage: string, detail?: Record<string, unknown>) {
  if (detail) console.info("[lan-sync]", stage, detail);
  else console.info("[lan-sync]", stage);
}

function snapshotEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function fingerprint(value: unknown): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return "";
  }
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

const listeners = new Set<LiveListener>();
let started = false;
let pollTimer: number | null = null;
let cyclePromise: Promise<void> | null = null;
let cycleAbort: AbortController | null = null;
let cycleKind: "pull" | "push" | null = null;
let inFlightPush:
  | { meetingId: string; folderPath: string; generation: number }
  | null = null;
let pollDelayMs = POLL_MS;
let consecutiveFailures = 0;
let biasRemoteApplySuppressed = false;
let lastAppliedBiasJson = "";
let pendingByMeeting: Record<string, PendingEntry> = {};
let ackByMeeting: Record<string, AckEntry> = {};
let lastStatus: LanSyncUiStatus = { phase: "off", pending: false };
let hostname: string | undefined;
let lastOkAt: string | undefined;
let statusEmitCount = 0;
let wakeRequested = false;

export function setBiasRemoteApplySuppressed(suppressed: boolean) {
  biasRemoteApplySuppressed = suppressed;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota */
  }
}

function currentMeetingContext() {
  const manifest = loadMeetingManifest();
  return {
    meetingId: manifest?.meetingId?.trim() ?? "",
    folderPath: manifest?.meetingFolderPath?.trim() ?? "",
  };
}

function isPendingEntry(entry: PendingEntry | undefined): entry is PendingEntry {
  if (!entry) return false;
  return entry.generation > entry.ackedGeneration;
}

function hasAnyPending() {
  return Object.values(pendingByMeeting).some(isPendingEntry);
}

function queueSize() {
  return Object.values(pendingByMeeting).filter(isPendingEntry).length;
}

function persistPendingMap() {
  const meetings: Record<string, PendingEntry> = {};
  for (const [id, entry] of Object.entries(pendingByMeeting)) {
    if (!isPendingEntry(entry)) continue;
    meetings[id] = entry;
  }
  writeJson(PENDING_STORE_KEY, { version: 2, meetings } satisfies PendingFileV2);
}

function persistAckMap() {
  writeJson(ACK_STORE_KEY, { version: 2, meetings: ackByMeeting } satisfies AckFileV2);
}

function migrateLegacyPending(): Record<string, PendingEntry> {
  const v2 = readJson<PendingFileV2 | Record<string, PendingEntry>>(PENDING_STORE_KEY);
  const meetings: Record<string, PendingEntry> = {};
  if (v2 && typeof v2 === "object" && "version" in v2 && v2.version === 2 && v2.meetings) {
    Object.assign(meetings, v2.meetings);
  }
  const v1 = readJson<PendingEntry & { generation?: number }>(PENDING_STORE_KEY_V1);
  if (v1?.meetingId && v1.folderPath) {
    if (!meetings[v1.meetingId]) {
      meetings[v1.meetingId] = {
        meetingId: v1.meetingId,
        folderPath: v1.folderPath,
        generation: Math.max(1, Number(v1.generation || 1)),
        ackedGeneration: Number(v1.ackedGeneration || 0),
        assessments: v1.assessments ?? null,
        bias: v1.bias ?? null,
        resultedSp: v1.resultedSp ?? null,
      };
    }
  }
  return meetings;
}

function migrateLegacyAck(): Record<string, AckEntry> {
  const v2 = readJson<AckFileV2>(ACK_STORE_KEY);
  const meetings: Record<string, AckEntry> = {};
  if (v2?.version === 2 && v2.meetings) Object.assign(meetings, v2.meetings);
  const v1 = readJson<AckEntry>(ACK_STORE_KEY_V1);
  if (v1?.meetingId && !meetings[v1.meetingId]) meetings[v1.meetingId] = v1;
  return meetings;
}

function restorePersistedState() {
  pendingByMeeting = migrateLegacyPending();
  ackByMeeting = migrateLegacyAck();
  persistPendingMap();
  persistAckMap();
}

function noteSyncOk() {
  consecutiveFailures = 0;
  if (pollDelayMs === POLL_MS) return;
  pollDelayMs = POLL_MS;
}

function noteSyncError() {
  consecutiveFailures += 1;
  pollDelayMs = Math.min(
    POLL_ERROR_MAX_MS,
    pollDelayMs === POLL_MS ? POLL_MS * 2 : pollDelayMs * 2,
  );
}

function emitStatus(partial: Partial<LanSyncUiStatus>, options?: { force?: boolean }) {
  const next: LanSyncUiStatus = { ...lastStatus, hostname, lastOkAt, ...partial };
  const colourChanged =
    next.phase !== lastStatus.phase ||
    Boolean(next.pending) !== Boolean(lastStatus.pending) ||
    (next.error || "") !== (lastStatus.error || "") ||
    (next.meetingId || "") !== (lastStatus.meetingId || "");
  const lastOkMinute = lastStatus.lastOkAt?.slice(0, 16);
  const nextOkMinute = next.lastOkAt?.slice(0, 16);
  if (!options?.force && !colourChanged && lastOkMinute === nextOkMinute) {
    lastStatus = next;
    return;
  }
  lastStatus = next;
  statusEmitCount += 1;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LAN_SYNC_STATUS_EVENT, { detail: lastStatus }));
  }
}

function persistAssessmentsMap(value: unknown): Record<string, Assessment> {
  const raw = value && typeof value === "object" ? (value as Record<string, Assessment>) : {};
  return Object.fromEntries(
    Object.entries(raw).map(([key, assessment]) => [key, persistAssessmentForSync(assessment)]),
  );
}

function rememberAck(doc: LanLiveDoc) {
  const meetingId = String(doc.meetingId || "").trim();
  if (!meetingId) return;
  ackByMeeting[meetingId] = {
    meetingId,
    revision: Number(doc.revision || 0),
    assessments: fingerprint(persistAssessmentsMap(doc.assessments ?? {})),
    bias: fingerprint(doc.bias ?? null),
    resultedSp: fingerprint(doc.resultedSp ?? null),
  };
  persistAckMap();
}

function applyDoc(doc: LanLiveDoc, source: "push" | "pull") {
  const meetingId = String(doc.meetingId || "").trim();
  const currentId = loadMeetingManifest()?.meetingId?.trim() ?? "";
  rememberAck(doc);
  if (currentId && meetingId && currentId !== meetingId) {
    log("apply-skip-meeting-mismatch", { currentId, remoteMeetingId: meetingId, source });
    return;
  }
  const revision = Number(doc.revision || 0);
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

function abortCycle(reason: "superseded" | "disabled") {
  if (!cycleAbort || cycleAbort.signal.aborted) return;
  try {
    cycleAbort.abort(reason);
  } catch {
    cycleAbort.abort();
  }
}

function nextFlushTarget(currentMeetingId: string): PendingEntry | null {
  const current = pendingByMeeting[currentMeetingId];
  if (isPendingEntry(current) && current.folderPath) return current;
  for (const entry of Object.values(pendingByMeeting)) {
    if (isPendingEntry(entry) && entry.folderPath && entry.meetingId) return entry;
  }
  return null;
}

function ackPendingGeneration(meetingId: string, generation: number) {
  const entry = pendingByMeeting[meetingId];
  if (!entry) return;
  if (entry.generation !== generation) {
    log("push-ack-keep-newer", {
      meetingId,
      ackedGeneration: generation,
      pendingGeneration: entry.generation,
    });
    return;
  }
  delete pendingByMeeting[meetingId];
  persistPendingMap();
}

async function tick() {
  const config = loadLanSyncConfig();
  const manifest: MeetingManifest | null = loadMeetingManifest();
  const currentFolder = manifest?.meetingFolderPath?.trim() ?? "";
  const currentMeetingId = manifest?.meetingId?.trim() ?? "";
  if (!config || !currentFolder || !currentMeetingId) {
    emitStatus({
      phase: "off",
      pending: hasAnyPending(),
      meetingId: currentMeetingId || undefined,
      error: undefined,
    });
    return;
  }

  const flush = nextFlushTarget(currentMeetingId);
  cycleAbort = new AbortController();
  const signal = cycleAbort.signal;
  try {
    if (flush) {
      emitStatus({ phase: "syncing", pending: true, meetingId: currentMeetingId });
      log("queue-flush", {
        meetingId: flush.meetingId,
        folderPath: flush.folderPath,
        generation: flush.generation,
        queueSize: queueSize(),
        currentMeetingId,
        assessmentKeys: flush.assessments ? Object.keys(flush.assessments).length : 0,
      });
      const gen = flush.generation;
      cycleKind = "push";
      inFlightPush = { meetingId: flush.meetingId, folderPath: flush.folderPath, generation: gen };
      const result = await pushLiveDoc({
        folderPath: flush.folderPath,
        meetingId: flush.meetingId,
        deviceId: deviceId(),
        assessments: flush.assessments ?? undefined,
        bias: flush.bias ?? undefined,
        resultedSp: flush.resultedSp ?? undefined,
        config,
        signal,
        queueSize: queueSize(),
      });
      inFlightPush = null;
      if (result.cancelled) {
        log("push-cancelled", {
          requestId: result.requestId,
          reason: result.cancelReason,
          meetingId: flush.meetingId,
        });
        return;
      }
      if (!result.ok) {
        noteSyncError();
        emitStatus({
          phase: "error",
          pending: true,
          meetingId: currentMeetingId,
          error: result.error,
        });
        persistPendingMap();
        return;
      }
      noteSyncOk();
      if (result.doc) applyDoc({ ...result.doc, meetingId: result.doc.meetingId || flush.meetingId }, "push");
      ackPendingGeneration(flush.meetingId, gen);
      lastOkAt = new Date().toISOString();
      emitStatus({
        phase: hasAnyPending() ? "pending" : "connected",
        pending: hasAnyPending(),
        meetingId: currentMeetingId,
        error: undefined,
        lastOkAt,
      });
      return;
    }

    cycleKind = "pull";
    const pulled = await pullLiveDoc({
      folderPath: currentFolder,
      revision: ackByMeeting[currentMeetingId]?.revision ?? 0,
      config,
      signal,
      queueSize: 0,
    });
    if (pulled.cancelled) {
      log("pull-cancelled", { requestId: pulled.requestId, reason: pulled.cancelReason });
      return;
    }
    if (!pulled.ok) {
      noteSyncError();
      emitStatus({
        phase: "error",
        pending: hasAnyPending(),
        meetingId: currentMeetingId,
        error: pulled.error,
      });
      return;
    }
    noteSyncOk();
    lastOkAt = lastOkAt ?? new Date().toISOString();
    if (pulled.unchanged) {
      emitStatus({
        phase: hasAnyPending() ? "pending" : "connected",
        pending: hasAnyPending(),
        meetingId: currentMeetingId,
        error: undefined,
        lastOkAt,
      });
      return;
    }
    if (pulled.doc) applyDoc(pulled.doc, "pull");
    lastOkAt = new Date().toISOString();
    emitStatus({
      phase: hasAnyPending() ? "pending" : "connected",
      pending: hasAnyPending(),
      meetingId: currentMeetingId,
      error: undefined,
      lastOkAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    log("tick-failed", { error: message });
    noteSyncError();
    emitStatus({
      phase: "error",
      pending: hasAnyPending(),
      meetingId: currentMeetingId,
      error: message,
    });
  } finally {
    cycleKind = null;
    cycleAbort = null;
    inFlightPush = null;
  }
}

async function runCycle() {
  if (cyclePromise) {
    if (hasAnyPending() && cycleKind === "pull") abortCycle("superseded");
    wakeRequested = true;
    await cyclePromise;
    return;
  }
  do {
    wakeRequested = false;
    cyclePromise = tick();
    try {
      await cyclePromise;
    } finally {
      cyclePromise = null;
    }
  } while (started && (wakeRequested || (hasAnyPending() && lastStatus.phase !== "error")));
}

function armTimer() {
  if (typeof window === "undefined") return;
  if (pollTimer != null) window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    void runCycle().finally(() => {
      if (started) armTimer();
    });
  }, pollDelayMs);
}

function ensurePolling() {
  if (typeof window === "undefined") return;
  if (!started) {
    started = true;
    restorePersistedState();
    log("poll-start", {
      intervalMs: pollDelayMs,
      deviceId: deviceId(),
      restoredPendingMeetings: Object.keys(pendingByMeeting).length,
    });
    void runCycle().finally(() => {
      if (started) armTimer();
    });
    return;
  }
  void runCycle();
}

export function startLanLiveSync() {
  ensurePolling();
}

export function stopLanLiveSync() {
  started = false;
  if (pollTimer != null && typeof window !== "undefined") {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  abortCycle("disabled");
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

export function getLanSyncDiagnostics() {
  const current = currentMeetingContext();
  const entry = pendingByMeeting[current.meetingId];
  return {
    started,
    cycleKind,
    pendingGeneration: entry?.generation ?? 0,
    ackedGeneration: entry?.ackedGeneration ?? 0,
    queueSize: queueSize(),
    pollDelayMs,
    consecutiveFailures,
    statusEmitCount,
    revision: ackByMeeting[current.meetingId]?.revision ?? 0,
    pending: hasAnyPending(),
    pendingMeetingIds: Object.keys(pendingByMeeting).filter((id) => isPendingEntry(pendingByMeeting[id])),
  };
}

function upsertPending(meetingId: string, folderPath: string, mutate: (entry: PendingEntry) => boolean) {
  if (!meetingId || !folderPath) {
    log("queue-skip-missing-meeting-context", { meetingId, folderPath });
    return false;
  }
  const existing = pendingByMeeting[meetingId] ?? {
    meetingId,
    folderPath,
    generation: 0,
    ackedGeneration: 0,
    assessments: null,
    bias: null,
    resultedSp: null,
  };
  const next: PendingEntry = { ...existing, meetingId, folderPath };
  if (!mutate(next)) return false;
  next.generation = existing.generation + 1;
  pendingByMeeting[meetingId] = next;
  persistPendingMap();
  log("queued", { meetingId, folderPath, generation: next.generation, queueSize: queueSize() });
  emitStatus({
    phase: "pending",
    pending: true,
    meetingId: currentMeetingContext().meetingId || meetingId,
  });
  ensurePolling();
  return true;
}

export function queueLanAssessments(assessments: Record<string, Assessment>) {
  const { meetingId, folderPath } = currentMeetingContext();
  const normalized = Object.fromEntries(
    Object.entries(assessments).map(([key, value]) => [key, persistAssessmentForSync(value)]),
  );
  const ack = ackByMeeting[meetingId];
  upsertPending(meetingId, folderPath, (entry) => {
    if (snapshotEqual(entry.assessments, normalized)) return false;
    if (ack?.assessments && fingerprint(normalized) === ack.assessments) {
      log("idb-queued-skip-acked", { meetingId });
      return false;
    }
    entry.assessments = normalized;
    return true;
  });
}

export function queueLanBias(bias: RaceDayBiasState) {
  const { meetingId, folderPath } = currentMeetingContext();
  const ack = ackByMeeting[meetingId];
  upsertPending(meetingId, folderPath, (entry) => {
    if (snapshotEqual(entry.bias, bias)) return false;
    if (ack?.bias && fingerprint(bias) === ack.bias) {
      log("bias-queued-skip-acked", { meetingId });
      return false;
    }
    entry.bias = bias;
    return true;
  });
}

export function queueLanResultedSp(sp: ResultedSpMeetingState) {
  const current = currentMeetingContext();
  const meetingId = sp.meetingId?.trim() || current.meetingId;
  const folderPath =
    meetingId === current.meetingId ? current.folderPath : pendingByMeeting[meetingId]?.folderPath || "";
  if (!folderPath) {
    log("sp-queued-skip-unknown-folder", { meetingId });
    return;
  }
  const ack = ackByMeeting[meetingId];
  upsertPending(meetingId, folderPath, (entry) => {
    if (snapshotEqual(entry.resultedSp, sp)) return false;
    if (ack?.resultedSp && fingerprint(sp) === ack.resultedSp) {
      log("sp-queued-skip-acked", { meetingId });
      return false;
    }
    entry.resultedSp = sp;
    return true;
  });
}

export function assessmentsSnapshotEqual(
  local: Record<string, Assessment>,
  remote: Record<string, Assessment>,
): boolean {
  return snapshotEqual(local, remote);
}

export function getLanPendingSnapshotForTests() {
  return {
    pendingByMeeting: JSON.parse(JSON.stringify(pendingByMeeting)) as Record<string, PendingEntry>,
    ackByMeeting: JSON.parse(JSON.stringify(ackByMeeting)) as Record<string, AckEntry>,
    inFlightPush,
  };
}

export function resetLanSyncRuntimeForTests() {
  if (pollTimer != null && typeof window !== "undefined") window.clearTimeout(pollTimer);
  abortCycle("disabled");
  started = false;
  pollTimer = null;
  cyclePromise = null;
  cycleAbort = null;
  cycleKind = null;
  inFlightPush = null;
  pollDelayMs = POLL_MS;
  consecutiveFailures = 0;
  biasRemoteApplySuppressed = false;
  lastAppliedBiasJson = "";
  pendingByMeeting = {};
  ackByMeeting = {};
  lastStatus = { phase: "off", pending: false };
  hostname = undefined;
  lastOkAt = undefined;
  statusEmitCount = 0;
  wakeRequested = false;
  listeners.clear();
}
