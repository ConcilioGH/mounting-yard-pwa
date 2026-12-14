"use strict";

const assert = require("node:assert/strict");
const { mergeAssessments, mergeLiveDoc } = require("../lan-sync-live-merge.js");

const older = {
  "R1-1": { positive: { "Clean+": 2 }, negative: {}, gear: {}, notes: "", updatedAt: "2026-12-02T00:00:01.000Z" },
};
const newerClear = {
  "R1-1": { positive: {}, negative: {}, gear: {}, notes: "", updatedAt: "2026-12-02T00:00:05.000Z" },
};
const mergedEmptyMap = mergeAssessments(older, newerClear);
assert.equal(mergedEmptyMap["R1-1"].positive["Clean+"], 2, "empty positive map must not drop the other device's factors");

const explicitZero = mergeAssessments(older, {
  "R1-1": { positive: { "Clean+": 0 }, negative: {}, gear: {}, notes: "", updatedAt: "2026-12-02T00:00:05.000Z" },
});
assert.equal(explicitZero["R1-1"].positive["Clean+"], 0);

const simultaneous = mergeAssessments(
  {
    "R1-1": {
      positive: { "Clean+": 2 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:01.000Z",
    },
  },
  {
    "R1-1": {
      positive: { "Fluent+": 1 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:02.000Z",
    },
  },
);
assert.equal(simultaneous["R1-1"].positive["Clean+"], 2);
assert.equal(simultaneous["R1-1"].positive["Fluent+"], 1);

const sameFactorOlder = mergeAssessments(
  {
    "R1-1": {
      positive: { "Clean+": 1 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:03.000Z",
    },
  },
  {
    "R1-1": {
      positive: { "Clean+": 2 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:04.000Z",
    },
  },
);
assert.equal(sameFactorOlder["R1-1"].positive["Clean+"], 2, "newer same-factor edit wins");

const sameFactorKeepLocal = mergeAssessments(
  {
    "R1-1": {
      positive: { "Clean+": 3 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:09.000Z",
    },
  },
  {
    "R1-1": {
      positive: { "Clean+": 1 },
      negative: {},
      gear: {},
      notes: "",
      updatedAt: "2026-12-02T00:00:08.000Z",
    },
  },
);
assert.equal(sameFactorKeepLocal["R1-1"].positive["Clean+"], 3, "older same-factor edit loses");

const union = mergeAssessments(older, {
  "R1-2": { positive: {}, negative: {}, gear: {}, notes: "", updatedAt: "2026-12-02T00:00:02.000Z" },
});
assert.equal(union["R1-1"].positive["Clean+"], 2);
assert.ok(union["R1-2"]);

const live = mergeLiveDoc(
  { meetingId: "2026-11-14-sandown-hillside", revision: 1, assessments: older, bias: null, resultedSp: null },
  { meetingId: "2026-11-14-sandown-hillside", deviceId: "laptop", assessments: {} },
);
assert.equal(live.assessments["R1-1"].positive["Clean+"], 2);
assert.equal(live.revision, 1, "unchanged payload must not bump hub revision");

const liveEcho = mergeLiveDoc(live, {
  meetingId: "2026-11-14-sandown-hillside",
  deviceId: "ipad",
  assessments: older,
});
assert.equal(liveEcho.revision, 1, "echo of the same observations must not bump revision");

const cleared = mergeAssessments(
  {
    "R1-1": {
      positive: { "Clean+": 2 },
      negative: {},
      gear: { FT: [1] },
      defecation: { consistency: "solid" },
      urinationObserved: true,
      notes: "",
      updatedAt: "2026-12-02T00:00:01.000Z",
      fieldUpdatedAt: {
        "positive:Clean+": "2026-12-02T00:00:01.000Z",
        "gear:FT": "2026-12-02T00:00:01.000Z",
        defecation: "2026-12-02T00:00:01.000Z",
        urinationObserved: "2026-12-02T00:00:01.000Z",
      },
    },
  },
  {
    "R1-1": {
      positive: { "Clean+": 0 },
      negative: {},
      gear: { FT: [] },
      defecation: null,
      urinationObserved: false,
      notes: "",
      updatedAt: "2026-12-02T00:00:09.000Z",
      fieldUpdatedAt: {
        "positive:Clean+": "2026-12-02T00:00:09.000Z",
        "gear:FT": "2026-12-02T00:00:09.000Z",
        defecation: "2026-12-02T00:00:09.000Z",
        urinationObserved: "2026-12-02T00:00:09.000Z",
      },
    },
  },
);
assert.equal(cleared["R1-1"].positive["Clean+"], 0);
assert.equal(cleared["R1-1"].defecation, null);
assert.equal(cleared["R1-1"].urinationObserved, false);
assert.deepEqual(cleared["R1-1"].gear.FT, []);

console.log("lan-sync-live-merge tests passed");
