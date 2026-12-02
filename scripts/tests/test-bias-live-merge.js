"use strict";

const assert = require("node:assert/strict");
const { mergeBiasState } = require("../lan-sync-live-merge.js");

const localWithLanes = {
  meetingLabel: "Warwick Farm · 2026-12-02",
  updatedAt: "2026-12-02T06:00:00.000Z",
  races: [
    {
      raceNo: "6",
      first: { positionCode: "2", sp: "", updatedAt: "2026-12-02T06:01:00.000Z" },
      second: { positionCode: "4", sp: "" },
      third: { positionCode: "1", sp: "" },
      fourth: { positionCode: "7", sp: "" },
    },
  ],
};

const remoteSpOnlyNewerDoc = {
  meetingLabel: "Warwick Farm · 2026-12-02",
  updatedAt: "2026-12-02T21:21:58.000Z",
  races: [
    {
      raceNo: "6",
      first: { positionCode: "", sp: "6", updatedAt: "2026-12-02T21:21:58.000Z", spUpdatedAt: "2026-12-02T21:21:58.000Z" },
      second: { positionCode: "", sp: "7", updatedAt: "2026-12-02T21:21:58.000Z", spUpdatedAt: "2026-12-02T21:21:58.000Z" },
      third: { positionCode: "", sp: "4.6", updatedAt: "2026-12-02T21:21:58.000Z", spUpdatedAt: "2026-12-02T21:21:58.000Z" },
      fourth: { positionCode: "", sp: "9", updatedAt: "2026-12-02T21:21:58.000Z", spUpdatedAt: "2026-12-02T21:21:58.000Z" },
    },
  ],
};

const merged = mergeBiasState(localWithLanes, remoteSpOnlyNewerDoc);
assert.equal(merged.races[0].first.positionCode, "2");
assert.equal(merged.races[0].second.positionCode, "4");
assert.equal(merged.races[0].first.sp, "6");
assert.equal(merged.races[0].fourth.sp, "9");

const twoDevices = mergeBiasState(
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:00.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "3", sp: "", positionCodeUpdatedAt: "2026-12-02T06:00:01.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:02.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "3", sp: "4.2", spUpdatedAt: "2026-12-02T06:00:02.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
);
assert.equal(twoDevices.races[0].first.positionCode, "3");
assert.equal(twoDevices.races[0].first.sp, "4.2");

const keepManualSp = mergeBiasState(
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:05.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "8", sp: "12", spUpdatedAt: "2026-12-02T06:00:05.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:04.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "", sp: "2.0", spUpdatedAt: "2026-12-02T06:00:04.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
);
assert.equal(keepManualSp.races[0].first.sp, "12");
assert.equal(keepManualSp.races[0].first.positionCode, "8");

const explicitLaneClear = mergeBiasState(
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:01.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "4", sp: "3.2", positionCodeUpdatedAt: "2026-12-02T06:00:01.000Z", spUpdatedAt: "2026-12-02T06:00:01.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
  {
    meetingLabel: "t",
    updatedAt: "2026-12-02T06:00:09.000Z",
    races: [
      {
        raceNo: "1",
        first: { positionCode: "", sp: "3.2", positionCodeUpdatedAt: "2026-12-02T06:00:09.000Z", spUpdatedAt: "2026-12-02T06:00:01.000Z" },
        second: { positionCode: "", sp: "" },
        third: { positionCode: "", sp: "" },
        fourth: { positionCode: "", sp: "" },
      },
    ],
  },
);
assert.equal(explicitLaneClear.races[0].first.positionCode, "");
assert.equal(explicitLaneClear.races[0].first.sp, "3.2");

console.log("bias-live-merge tests passed");
