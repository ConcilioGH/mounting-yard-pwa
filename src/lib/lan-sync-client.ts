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
    const res = await fetchLan(`${config.url}/v1/status`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.token}` },
    });
    const data = (await res.json()) as LanSyncHealth & { error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, hostname: data.hostname, ips: data.ips };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unreachable" };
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
    const res = await fetchLan(`${config.url}/v1/export`, {
      method: "POST",
      headers: authHeaders(config.token),
      body: JSON.stringify({
        folderPath: options.folderPath,
        filename: options.filename,
        content: options.content,
      }),
    });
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

async function fetchLan(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LAN_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function pullLiveDoc(options: {
  folderPath: string;
  revision?: number;
  config?: LanSyncConfig | null;
}): Promise<{
  ok: boolean;
  unchanged?: boolean;
  revision?: number;
  doc?: LanLiveDoc;
  error?: string;
}> {
  const cfg = options.config === undefined ? loadLanSyncConfig() : options.config;
  if (!cfg) return { ok: false, error: "Laptop sync is not configured" };
  try {
    const url = new URL(`${cfg.url}/v1/live`);
    url.searchParams.set("folder", options.folderPath);
    if (options.revision) url.searchParams.set("rev", String(options.revision));
    logLan("pull-request", { folder: options.folderPath, rev: options.revision ?? 0 });
    const res = await fetchLan(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    const data = (await res.json()) as {
      ok?: boolean;
      unchanged?: boolean;
      revision?: number;
      doc?: LanLiveDoc;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      logLan("pull-failed", { error: data.error || `HTTP ${res.status}` });
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    logLan("pull-ok", {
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
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unreachable";
    logLan("pull-failed", { error: message });
    return { ok: false, error: message };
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
}): Promise<{ ok: boolean; revision?: number; doc?: LanLiveDoc; error?: string; skipped?: boolean }> {
  const config = options.config === undefined ? loadLanSyncConfig() : options.config;
  if (!config) return { ok: false, skipped: true, error: "Laptop sync is not configured" };
  try {
    logLan("push-request", {
      folder: options.folderPath,
      meetingId: options.meetingId,
      deviceId: options.deviceId,
      assessmentKeys: options.assessments ? Object.keys(options.assessments).length : undefined,
      hasBias: options.bias != null,
      hasSp: options.resultedSp != null,
    });
    const res = await fetchLan(`${config.url}/v1/live`, {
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
    });
    const data = (await res.json()) as {
      ok?: boolean;
      revision?: number;
      doc?: LanLiveDoc;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      logLan("push-failed", { error: data.error || `HTTP ${res.status}` });
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    logLan("push-ok", {
      revision: data.revision ?? 0,
      meetingId: data.doc?.meetingId,
      savedKeys: data.doc ? Object.keys(data.doc.assessments || {}).length : 0,
    });
    return { ok: true, revision: data.revision, doc: data.doc };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unreachable";
    logLan("push-failed", { error: message });
    return { ok: false, error: message };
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
    const res = await fetchLan(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    const data = (await res.json()) as { ok?: boolean; content?: string; path?: string; error?: string };
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, content: data.content, path: data.path };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unreachable" };
  }
}
