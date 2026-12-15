import assert from "node:assert/strict";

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
  const navigatorState = { onLine: true };
  (globalThis as unknown as { localStorage: typeof localStorage }).localStorage = localStorage;
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => navigatorState.onLine,
  });
  return { localStorage, navigatorState, store };
}

const { navigatorState } = installBrowserShim();
const offline = await import("../../src/lib/meeting-library-offline.ts");

const meetingA = {
  id: "meetings/2099-01-01-sync-test-a/sync_test_a_2099-01-01_master.csv",
  label: "2099-01-01 · Sync Test A",
  date: "2099-01-01",
  track: "sync-test-a",
  trackLabel: "Sync Test A",
  relativePath: "meetings/2099-01-01-sync-test-a/sync_test_a_2099-01-01_master.csv",
  fileName: "sync_test_a_2099-01-01_master.csv",
  modifiedAt: "2026-12-15T00:00:00.000Z",
  meetingId: "2099-01-01-sync-test-a",
};

const meetingB = {
  ...meetingA,
  id: "meetings/2099-01-02-sync-test-b/sync_test_b_2099-01-02_master.csv",
  label: "2099-01-02 · Sync Test B",
  date: "2099-01-02",
  track: "sync-test-b",
  trackLabel: "Sync Test B",
  relativePath: "meetings/2099-01-02-sync-test-b/sync_test_b_2099-01-02_master.csv",
  fileName: "sync_test_b_2099-01-02_master.csv",
  meetingId: "2099-01-02-sync-test-b",
};

offline.saveCachedMeetingLibrary([meetingA, meetingB]);
assert.equal(offline.loadCachedMeetingLibrary().length, 2);

const kept = offline.adoptNetworkMeetingLibrary([]);
assert.equal(kept.replaced, false);
assert.equal(kept.meetings.length, 2, "must not replace a valid cache with an empty list");

const replaced = offline.adoptNetworkMeetingLibrary([meetingA]);
assert.equal(replaced.replaced, true);
assert.equal(replaced.meetings.length, 1);

offline.saveCachedMeetingLibrary([meetingA, meetingB]);
offline.saveMeetingCsv(meetingA, "race_id,horse\nR1,ZZZ SYNC TEST A R1-1");
offline.saveMeetingCsv(meetingB, "race_id,horse\nR1,ZZZ SYNC TEST B R1-1");
assert.equal(offline.isMeetingDownloaded(meetingA.meetingId), true);
assert.equal(offline.isMeetingDownloaded(meetingB.meetingId), true);

offline.saveAssessmentsArchive(meetingA.meetingId, {
  "R1-1": {
    positive: { "Clean+": 1 },
    negative: {},
    gear: {},
    notes: "A",
    updatedAt: "2026-12-15T00:00:00.000Z",
  },
});
offline.saveAssessmentsArchive(meetingB.meetingId, {
  "R1-1": {
    positive: { "Clean+": 2 },
    negative: {},
    gear: {},
    notes: "B",
    updatedAt: "2026-12-15T00:00:01.000Z",
  },
});
assert.equal(offline.loadAssessmentsArchive(meetingA.meetingId)?.["R1-1"]?.notes, "A");
assert.equal(offline.loadAssessmentsArchive(meetingB.meetingId)?.["R1-1"]?.notes, "B");

const failedRefresh = await offline.refreshMeetingLibraryCatalog(async () => {
  throw new Error("no-response");
});
assert.equal(failedRefresh.fromNetwork, false);
assert.equal(failedRefresh.meetings.length, 2);
assert.match(failedRefresh.error || "", /saved list/i);

const emptyRefresh = await offline.refreshMeetingLibraryCatalog(async () => {
  return new Response(JSON.stringify({ ok: true, meetings: [] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
assert.equal(emptyRefresh.meetings.length, 2, "empty network catalog must keep cache");

navigatorState.onLine = false;
const cachedCsv = await offline.downloadMeetingCsv(meetingA, async () => {
  throw new Error("should not fetch while offline when cached");
});
assert.match(cachedCsv, /SYNC TEST A/);

const unsaved = {
  ...meetingA,
  meetingId: "2099-01-03-sync-test-c",
  relativePath: "meetings/2099-01-03-sync-test-c/sync_test_c_2099-01-03_master.csv",
};
await assert.rejects(
  () => offline.downloadMeetingCsv(unsaved, async () => new Response("nope")),
  /not saved for offline/i,
);

console.log("test-meeting-library-offline: ok");
