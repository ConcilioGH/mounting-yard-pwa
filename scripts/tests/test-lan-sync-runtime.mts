import assert from "node:assert/strict";
import { LAN_FETCH_TIMEOUT_MS } from "../../src/lib/lan-sync-client";

type Assessment = {
  positive: Record<string, number>;
  negative: Record<string, number>;
  gear: Record<string, never>;
  notes: string;
  updatedAt: string;
};

function installBrowserShim() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const windowObj = {
    localStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    addEventListener: (type: string, handler: (event: Event) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(handler);
    },
    removeEventListener: (type: string, handler: (event: Event) => void) => {
      listeners.get(type)?.delete(handler);
    },
    dispatchEvent: (event: Event) => {
      listeners.get(event.type)?.forEach((handler) => handler(event));
      return true;
    },
  };
  (globalThis as unknown as { window: typeof windowObj }).window = windowObj;
  (globalThis as unknown as { localStorage: typeof localStorage }).localStorage = localStorage;
  (globalThis as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent = class CustomEvent<T = unknown> extends Event {
    detail: T;
    constructor(type: string, init?: CustomEventInit<T>) {
      super(type);
      this.detail = (init?.detail ?? undefined) as T;
    }
  } as unknown as typeof CustomEvent;
  return { localStorage, windowObj, store };
}

const { localStorage, windowObj } = installBrowserShim();
const runtime = await import("../../src/lib/lan-sync-runtime");

function assessment(updatedAt: string, clean = 2): Assessment {
  return {
    positive: { "Clean+": clean },
    negative: {},
    gear: {},
    notes: "",
    updatedAt,
  };
}

function biasState(label: string, code: string) {
  return {
    meetingLabel: label,
    updatedAt: "2026-07-25T00:00:00.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: code, sp: "2.00", updatedAt: "2026-07-25T00:00:00.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  };
}

function seedMeeting(meetingId: string, folder = `meetings/${meetingId}`) {
  const historical = meetingId.startsWith("historical") || meetingId.includes("meeting-b");
  localStorage.setItem(
    "mounting-yard-meeting-manifest-v1",
    JSON.stringify({
      meetingId,
      meetingFolderPath: folder,
      meetingKey: meetingId,
      trackName: historical ? "MeetingB" : "MeetingA",
      trackSlug: historical ? "meeting-b" : "meeting-a",
      date: historical ? "2026-01-02" : "2026-01-01",
      raceNos: ["1"],
      importedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  localStorage.setItem("yard-lan-sync", JSON.stringify({ url: "http://lan.test", token: "secret-token" }));
}

function abortError() {
  const error = new Error("signal is aborted without reason");
  error.name = "AbortError";
  return error;
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function main() {
  type Posted = { meetingId: string; folder: string; assessments?: unknown; bias?: unknown };
  const posted: Posted[] = [];
  const methods: string[] = [];
  let mode: "ok" | "offline" | "hang-pull" | "hang-post" | "timeout" = "ok";
  let hangPost: ((value?: unknown) => void) | null = null;
  const hub = new Map<string, { revision: number; assessments: Record<string, Assessment>; bias: unknown }>();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.doesNotMatch(url, /secret-token/);
    const method = init?.method || "GET";
    const folder = new URL(url, "http://lan.test").searchParams.get("folder") || "";
    methods.push(`${method}:${folder || "live"}`);
    if (init?.body) assert.doesNotMatch(String(init.body), /secret-token/);

    if (mode === "offline") throw new Error("Failed to fetch");
    if (mode === "timeout") {
      await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(abortError()));
      });
    }
    if (mode === "hang-pull" && method === "GET") {
      await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(abortError()));
      });
    }
    if (mode === "hang-post" && method === "POST") {
      await new Promise((resolve, reject) => {
        hangPost = resolve;
        init?.signal?.addEventListener("abort", () => reject(abortError()));
      });
    }

    if (method === "POST") {
      const body = JSON.parse(String(init?.body || "{}")) as {
        meetingId: string;
        folderPath: string;
        assessments?: Record<string, Assessment>;
        bias?: unknown;
      };
      posted.push({
        meetingId: body.meetingId,
        folder: body.folderPath,
        assessments: body.assessments,
        bias: body.bias,
      });
      const prev = hub.get(body.meetingId) || { revision: 0, assessments: {}, bias: null };
      const next = {
        revision: prev.revision + 1,
        assessments: body.assessments || prev.assessments,
        bias: body.bias ?? prev.bias,
      };
      hub.set(body.meetingId, next);
      return new Response(
        JSON.stringify({
          ok: true,
          revision: next.revision,
          doc: {
            meetingId: body.meetingId,
            revision: next.revision,
            updatedAt: new Date().toISOString(),
            assessments: next.assessments,
            bias: next.bias,
            resultedSp: null,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    const fromQuery = folder.replace(/^meetings\//, "");
    const state = hub.get(fromQuery) || [...hub.values()][0];
    if (!state) {
      return new Response(JSON.stringify({ ok: true, unchanged: true, revision: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        unchanged: false,
        revision: state.revision,
        doc: {
          meetingId: fromQuery || "unknown",
          revision: state.revision,
          updatedAt: new Date().toISOString(),
          assessments: state.assessments,
          bias: state.bias,
          resultedSp: null,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const queuedTimers: Array<() => void> = [];
  windowObj.setTimeout = ((fn: () => void) => {
    queuedTimers.push(fn);
    return queuedTimers.length;
  }) as typeof windowObj.setTimeout;
  windowObj.clearTimeout = ((id: number) => {
    queuedTimers[id - 1] = () => undefined;
  }) as typeof windowObj.clearTimeout;

  async function flushTimers(count: number) {
    for (let i = 0; i < count; i += 1) {
      const timer = queuedTimers.shift();
      if (!timer) break;
      timer();
      await Promise.resolve();
      await Promise.resolve();
    }
  }

  const meetingA = "2026-01-01-meeting-a";
  const meetingB = "2026-01-02-meeting-b";
  const folderA = "meetings/2026-01-01-meeting-a";
  const folderB = "meetings/2026-01-02-meeting-b";

  seedMeeting(meetingA, folderA);
  runtime.resetLanSyncRuntimeForTests();
  seedMeeting(meetingA, folderA);
  runtime.startLanLiveSync();
  await waitFor(() => runtime.getLanSyncUiStatus().phase === "connected");

  const postsBeforeIdle = posted.length;
  const emitsBeforeIdle = runtime.getLanSyncDiagnostics().statusEmitCount;
  await flushTimers(Math.ceil((5 * 60 * 1000) / 1500));
  assert.equal(posted.length, postsBeforeIdle, "idle polling must not POST");
  assert.equal(runtime.getLanSyncDiagnostics().statusEmitCount, emitsBeforeIdle);

  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T00:00:00.000Z", 2) });
  await waitFor(() => posted.length > postsBeforeIdle);
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T00:00:00.000Z", 2) });
  assert.equal(
    runtime.getLanPendingSnapshotForTests().pendingByMeeting[meetingA],
    undefined,
    "acked snapshot must not remain pending",
  );

  mode = "offline";
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T01:00:00.000Z", 4) });
  runtime.queueLanBias(biasState("Meeting A", "A1"));
  await waitFor(() => runtime.getLanSyncDiagnostics().pending === true);
  assert.ok(runtime.getLanPendingSnapshotForTests().pendingByMeeting[meetingA]);

  seedMeeting(meetingB, folderB);
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-02T01:00:00.000Z", 7) });
  runtime.queueLanBias(biasState("Meeting B", "B1"));
  const bothPending = runtime.getLanPendingSnapshotForTests().pendingByMeeting;
  assert.ok(bothPending[meetingA], "switching meetings must not discard Meeting A pending");
  assert.ok(bothPending[meetingB], "Meeting B pending must be stored independently");
  assert.equal(bothPending[meetingA].folderPath, folderA);
  assert.equal(bothPending[meetingB].folderPath, folderB);

  runtime.stopLanLiveSync();
  runtime.resetLanSyncRuntimeForTests();
  seedMeeting(meetingB, folderB);
  runtime.startLanLiveSync();
  const restored = runtime.getLanPendingSnapshotForTests().pendingByMeeting;
  assert.ok(restored[meetingA], "reopen must restore Meeting A pending without reopening A");
  assert.ok(restored[meetingB], "reopen must restore Meeting B pending");

  mode = "ok";
  posted.length = 0;
  runtime.startLanLiveSync();
  await waitFor(() => posted.length >= 2);
  const folders = posted.map((row) => row.folder).sort();
  const ids = posted.map((row) => row.meetingId).sort();
  assert.deepEqual(ids, [meetingA, meetingB].sort());
  assert.deepEqual(folders, [folderA, folderB].sort());
  for (const row of posted) {
    assert.equal(row.folder, `meetings/${row.meetingId}`);
  }
  assert.equal(hub.get(meetingA)?.assessments["R1-1"]?.positive["Clean+"], 4);
  assert.equal(hub.get(meetingB)?.assessments["R1-1"]?.positive["Clean+"], 7);
  await waitFor(() => runtime.getLanPendingSnapshotForTests().pendingMeetingIds?.length === 0 || runtime.getLanSyncDiagnostics().queueSize === 0);

  seedMeeting(meetingA, folderA);
  mode = "hang-post";
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T02:00:00.000Z", 8) });
  await waitFor(() => Boolean(hangPost) || methods.some((item) => item.startsWith("POST")));
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T02:00:05.000Z", 9) });
  const genDuringFlight = runtime.getLanPendingSnapshotForTests().pendingByMeeting[meetingA]?.generation;
  hangPost?.();
  hangPost = null;
  mode = "ok";
  await waitFor(() => {
    const pending = runtime.getLanPendingSnapshotForTests().pendingByMeeting[meetingA];
    return !pending || pending.generation !== genDuringFlight;
  });
  await waitFor(() => hub.get(meetingA)?.assessments["R1-1"]?.positive["Clean+"] === 9);
  assert.equal(hub.get(meetingA)?.assessments["R1-1"]?.positive["Clean+"], 9, "amendment during POST must not be lost");

  mode = "timeout";
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T03:00:00.000Z", 11) });
  await waitFor(() => runtime.getLanSyncUiStatus().phase === "error", LAN_FETCH_TIMEOUT_MS + 2000);
  assert.ok(
    runtime.getLanPendingSnapshotForTests().pendingByMeeting[meetingA],
    "timed-out POST must retain pending observations",
  );
  assert.match(runtime.getLanSyncUiStatus().error || "", /timed out/i);

  mode = "hang-pull";
  runtime.resetLanSyncRuntimeForTests();
  seedMeeting(meetingA, folderA);
  runtime.startLanLiveSync();
  await flushTimers(1);
  runtime.queueLanAssessments({ "R1-1": assessment("2026-01-01T04:00:00.000Z", 1) });
  await waitFor(() => posted.some((row) => row.meetingId === meetingA && row.folder === folderA));
  assert.notEqual(runtime.getLanSyncUiStatus().phase, "error");

  console.log("lan-sync-runtime tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
