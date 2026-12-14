const STORAGE_KEY = "yard-lan-sync";

export type LanSyncConfig = {
  url: string;
  token: string;
};

export type LanSyncHealth = {
  ok: boolean;
  hostname?: string;
  ips?: string[];
  error?: string;
};

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadLanSyncConfig(): LanSyncConfig | null {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LanSyncConfig>;
    const url = String(parsed.url ?? "").trim().replace(/\/+$/, "");
    const token = String(parsed.token ?? "").trim();
    if (!url || !token) return null;
    return { url, token };
  } catch {
    return null;
  }
}

export function saveLanSyncConfig(config: LanSyncConfig): void {
  storage()?.setItem(
    STORAGE_KEY,
    JSON.stringify({
      url: config.url.trim().replace(/\/+$/, ""),
      token: config.token.trim(),
    }),
  );
}

export function clearLanSyncConfig(): void {
  storage()?.removeItem(STORAGE_KEY);
}

export function normalizeLanSyncUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function lanSyncHealth(config: LanSyncConfig): Promise<LanSyncHealth> {
  try {
    const res = await fetchLan(
      `${config.url}/v1/status`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${config.token}` },
      },
      { operation: "health" },
    );
    const data = (await res.json()) as LanSyncHealth & { error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, hostname: data.hostname, ips: data.ips };
  } catch (error) {
    const classified = classifyLanNetworkError(
      error,
      (error as { cancelReason?: LanCancelReason }).cancelReason,
    );
    return { ok: false, error: classified.message };
  }
}

export async function pushExportToLanSync(options: {
  folderPath: string;
  filename: string;
  content: string;
  config?: LanSyncConfig | null;
}): Promise<{ ok: boolean; savedTo?: string; error?: string; skipped?: boolean }> {
  const config = options.config === undefined ? loadLanSyncConfig() : options.config;
  if (!config) return { ok: false, skipped: true, error: "Laptop sync is not configured" };
  try {
    const res = await fetchLan(
      `${config.url}/v1/export`,
      {
        method: "POST",
        headers: authHeaders(config.token),
        body: JSON.stringify({
          folderPath: options.folderPath,
          filename: options.filename,
          content: options.content,
        }),
      },
      { operation: "export" },
    );
    const data = (await res.json()) as { ok?: boolean; savedTo?: string; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, savedTo: data.savedTo };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unreachable" };
  }
}

export type LanLiveDoc = {
  meetingId: string;
  revision: number;
  updatedAt: string;
  assessments: Record<string, unknown>;
  bias: unknown;
  resultedSp: unknown;
  lastWriter?: { deviceId?: string; at?: string } | null;
};

function logLan(stage: string, detail?: Record<string, unknown>) {
  if (detail) console.info("[lan-sync]", stage, detail);
  else console.info("[lan-sync]", stage);
}

export const LAN_FETCH_TIMEOUT_MS = 4000;

export type LanCancelReason = "timeout" | "superseded" | "disabled";

export type LanRequestMeta = {
  requestId: string;
  operation: string;
  durationMs: number;
  cancelled: boolean;
  cancelReason?: LanCancelReason;
  queueSize?: number;
};

export type LanLiveResult = {
  ok: boolean;
  unchanged?: boolean;
  revision?: number;
  doc?: LanLiveDoc;
  error?: string;
  cancelled?: boolean;
  cancelReason?: LanCancelReason;
  skipped?: boolean;
  requestId?: string;
  durationMs?: number;
};

let requestSeq = 0;

export function nextLanRequestId(operation: string): string {
  requestSeq += 1;
  return `${operation}-${requestSeq}-${Date.now().toString(36)}`;
}

function abortMessage(reason: LanCancelReason): string {
  if (reason === "timeout") return "Laptop unreachable (timed out)";
  if (reason === "disabled") return "Laptop sync disabled";
  return "Request superseded";
}

export function classifyLanNetworkError(
  error: unknown,
  fallbackReason?: LanCancelReason,
): { cancelled: boolean; cancelReason?: LanCancelReason; message: string } {
  const named = fallbackReason;
  if (named === "timeout" || named === "superseded" || named === "disabled") {
    return {
      cancelled: named !== "timeout",
      cancelReason: named,
      message: abortMessage(named),
    };
  }
  const message = error instanceof Error ? error.message : "Laptop unreachable";
  const aborted =
    (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && (error.name === "AbortError" || /aborted without reason|The operation was aborted/i.test(error.message)));
  if (aborted) {
    // Bare abort() surfaces as this Chromium string; treat unknown abort as timeout-class failure.
    return {
      cancelled: false,
      cancelReason: "timeout",
      message: abortMessage("timeout"),
    };
  }
  return { cancelled: false, message: message || "Laptop unreachable" };
}

function readAbortReason(signal: AbortSignal | undefined): LanCancelReason | undefined {
  if (!signal?.aborted) return undefined;
  const raw = (signal as AbortSignal & { reason?: unknown }).reason;
  if (raw === "timeout" || raw === "superseded" || raw === "disabled") return raw;
  if (typeof raw === "string") {
    const lower = raw.toLowerCase();
    if (lower.includes("timeout")) return "timeout";
    if (lower.includes("disabled")) return "disabled";
    if (lower.includes("supersed") || lower.includes("replac")) return "superseded";
  }
  return undefined;
}

export async function fetchLan(
  url: string,
  init: RequestInit = {},
  options: {
    operation: string;
    timeoutMs?: number;
    extraSignal?: AbortSignal | null;
    queueSize?: number;
    requestId?: string;
  },
): Promise<Response> {
  const requestId = options.requestId ?? nextLanRequestId(options.operation);
  const timeoutMs = options.timeoutMs ?? LAN_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  let localReason: LanCancelReason | undefined;
  const started = Date.now();

  const abortWith = (reason: LanCancelReason) => {
    if (controller.signal.aborted) return;
    localReason = reason;
    try {
      controller.abort(reason);
    } catch {
      controller.abort();
    }
  };

  const onExtraAbort = () => {
    abortWith(readAbortReason(options.extraSignal ?? undefined) ?? "superseded");
  };
  if (options.extraSignal) {
    if (options.extraSignal.aborted) onExtraAbort();
    else options.extraSignal.addEventListener("abort", onExtraAbort, { once: true });
  }

  const timer = setTimeout(() => abortWith("timeout"), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    logLan("request", {
      requestId,
      operation: options.operation,
      durationMs: Date.now() - started,
      cancelled: false,
      queueSize: options.queueSize ?? 0,
      status: res.status,
    } satisfies LanRequestMeta & { status: number });
    return res;
  } catch (error) {
    const classified = classifyLanNetworkError(error, localReason ?? readAbortReason(controller.signal));
    logLan("request", {
      requestId,
      operation: options.operation,
      durationMs: Date.now() - started,
      cancelled: classified.cancelled,
      cancelReason: classified.cancelReason,
      queueSize: options.queueSize ?? 0,
    } satisfies LanRequestMeta);
    const wrapped = new Error(classified.message);
    (wrapped as Error & { cancelReason?: LanCancelReason; cancelled?: boolean; requestId?: string }).cancelReason =
      classified.cancelReason;
    (wrapped as Error & { cancelled?: boolean }).cancelled = classified.cancelled;
    (wrapped as Error & { requestId?: string }).requestId = requestId;
    throw wrapped;
  } finally {
    clearTimeout(timer);
    options.extraSignal?.removeEventListener("abort", onExtraAbort);
  }
}

export async function pullLiveDoc(options: {
  folderPath: string;
  revision?: number;
  config?: LanSyncConfig | null;
  signal?: AbortSignal | null;
  queueSize?: number;
}): Promise<LanLiveResult> {
  const cfg = options.config === undefined ? loadLanSyncConfig() : options.config;
  if (!cfg) return { ok: false, error: "Laptop sync is not configured" };
  const requestId = nextLanRequestId("pull");
  const started = Date.now();
  try {
    const url = new URL(`${cfg.url}/v1/live`);
    url.searchParams.set("folder", options.folderPath);
    if (options.revision) url.searchParams.set("rev", String(options.revision));
    logLan("pull-request", { requestId, folder: options.folderPath, rev: options.revision ?? 0, queueSize: options.queueSize ?? 0 });
    const res = await fetchLan(
      url.toString(),
      {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.token}` },
      },
      {
        operation: "pull",
        extraSignal: options.signal,
        queueSize: options.queueSize,
        requestId,
      },
    );
    const data = (await res.json()) as {
      ok?: boolean;
      unchanged?: boolean;
      revision?: number;
      doc?: LanLiveDoc;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      logLan("pull-failed", { requestId, error: data.error || `HTTP ${res.status}` });
      return { ok: false, error: data.error || `HTTP ${res.status}`, requestId, durationMs: Date.now() - started };
    }
    logLan("pull-ok", {
      requestId,
      unchanged: Boolean(data.unchanged),
      revision: data.revision ?? 0,
      meetingId: data.doc?.meetingId,
      assessmentKeys: data.doc ? Object.keys(data.doc.assessments || {}).length : 0,
    });
    return {
      ok: true,
      unchanged: data.unchanged,
      revision: data.revision,
      doc: data.doc,
      requestId,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const classified = classifyLanNetworkError(
      error,
      (error as { cancelReason?: LanCancelReason }).cancelReason,
    );
    logLan("pull-failed", {
      requestId,
      error: classified.message,
      cancelled: classified.cancelled,
      cancelReason: classified.cancelReason,
    });
    return {
      ok: false,
      cancelled: classified.cancelled,
      cancelReason: classified.cancelReason,
      error: classified.message,
      requestId,
      durationMs: Date.now() - started,
    };
  }
}

export async function pushLiveDoc(options: {
  folderPath: string;
  meetingId: string;
  deviceId: string;
  assessments?: Record<string, unknown>;
  bias?: unknown;
  resultedSp?: unknown;
  config?: LanSyncConfig | null;
  signal?: AbortSignal | null;
  queueSize?: number;
}): Promise<LanLiveResult> {
  const config = options.config === undefined ? loadLanSyncConfig() : options.config;
  if (!config) return { ok: false, skipped: true, error: "Laptop sync is not configured" };
  const requestId = nextLanRequestId("push");
  const started = Date.now();
  try {
    logLan("push-request", {
      requestId,
      folder: options.folderPath,
      meetingId: options.meetingId,
      deviceId: options.deviceId,
      assessmentKeys: options.assessments ? Object.keys(options.assessments).length : undefined,
      hasBias: options.bias != null,
      hasSp: options.resultedSp != null,
      queueSize: options.queueSize ?? 0,
    });
    const res = await fetchLan(
      `${config.url}/v1/live`,
      {
        method: "POST",
        headers: authHeaders(config.token),
        body: JSON.stringify({
          folderPath: options.folderPath,
          meetingId: options.meetingId,
          deviceId: options.deviceId,
          assessments: options.assessments,
          bias: options.bias,
          resultedSp: options.resultedSp,
        }),
      },
      {
        operation: "push",
        extraSignal: options.signal,
        queueSize: options.queueSize,
        requestId,
      },
    );
    const data = (await res.json()) as {
      ok?: boolean;
      unchanged?: boolean;
      revision?: number;
      doc?: LanLiveDoc;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      logLan("push-failed", { requestId, error: data.error || `HTTP ${res.status}` });
      return { ok: false, error: data.error || `HTTP ${res.status}`, requestId, durationMs: Date.now() - started };
    }
    logLan("push-ok", {
      requestId,
      revision: data.revision ?? 0,
      unchanged: Boolean(data.unchanged),
      meetingId: data.doc?.meetingId,
      savedKeys: data.doc ? Object.keys(data.doc.assessments || {}).length : 0,
    });
    return {
      ok: true,
      unchanged: data.unchanged,
      revision: data.revision,
      doc: data.doc,
      requestId,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const classified = classifyLanNetworkError(
      error,
      (error as { cancelReason?: LanCancelReason }).cancelReason,
    );
    logLan("push-failed", {
      requestId,
      error: classified.message,
      cancelled: classified.cancelled,
      cancelReason: classified.cancelReason,
    });
    return {
      ok: false,
      cancelled: classified.cancelled,
      cancelReason: classified.cancelReason,
      error: classified.message,
      requestId,
      durationMs: Date.now() - started,
    };
  }
}

export async function pullMeetingFileFromLanSync(
  relativePath: string,
  config?: LanSyncConfig | null,
): Promise<{ ok: boolean; content?: string; path?: string; error?: string }> {
  const cfg = config === undefined ? loadLanSyncConfig() : config;
  if (!cfg) return { ok: false, error: "Laptop sync is not configured" };
  try {
    const url = new URL(`${cfg.url}/v1/file`);
    url.searchParams.set("path", relativePath);
    const res = await fetchLan(
      url.toString(),
      {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.token}` },
      },
      { operation: "file" },
    );
    const data = (await res.json()) as { ok?: boolean; content?: string; path?: string; error?: string };
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, content: data.content, path: data.path };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unreachable" };
  }
}
