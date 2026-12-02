import assert from "node:assert/strict";
import { applyGearTileSelection } from "../../src/lib/gear.ts";
import { raceWornEarMuffs } from "../../src/lib/ear-muffs.ts";
import { scoreAssessment } from "../../src/lib/assessment-score.ts";
import { stampAssessmentPatch } from "../../src/lib/assessment-field-times.ts";
import { mergeAssessments } from "../../src/lib/lan-sync-live-merge.ts";
import { emptyAssessment } from "../../src/lib/utils.ts";
import type { Assessment } from "../../src/lib/types.ts";
import { raceWornEarMuffs as bakeRaceWorn } from "../create-master-csv.js";

function mergeAssessment(patch: Partial<Assessment>, base?: Assessment): Assessment {
  const b = base ?? emptyAssessment();
  const updatedAt = "2026-12-02T01:00:00.000Z";
  const merged: Assessment = {
    ...b,
    ...patch,
    positive: patch.positive ?? b.positive,
    negative: patch.negative ?? b.negative,
    gear: patch.gear ?? b.gear,
    wet: "wet" in patch ? patch.wet : b.wet,
    defecation: "defecation" in patch ? patch.defecation : b.defecation,
    urinationObserved: "urinationObserved" in patch ? patch.urinationObserved : b.urinationObserved,
    fetlockTape: "fetlockTape" in patch ? patch.fetlockTape : b.fetlockTape,
    notes: patch.notes ?? b.notes,
    updatedAt,
  };
  merged.fieldUpdatedAt = stampAssessmentPatch(b, patch, updatedAt);
  return merged;
}

assert.equal(raceWornEarMuffs("Ear Muffs (Pre-Race Only) ON"), false);
assert.equal(raceWornEarMuffs("Ear Muffs ON, Norton Bit ON"), true);
assert.equal(raceWornEarMuffs("Blinkers OFF FIRST TIME, Ear Muffs FIRST TIME, Ear Muffs (Pre-Race Only) OFF FIRST TIME"), true);
assert.equal(bakeRaceWorn("Ear Muffs (Pre-Race Only) ON"), false);

const emScore = scoreAssessment(emptyAssessment(), { earMuffsWorn: true });
assert.equal(emScore.earMuffsScore, -1);
assert.equal(emScore.net, -1);
const noEm = scoreAssessment(emptyAssessment(), { earMuffsWorn: false });
assert.equal(noEm.earMuffsScore, 0);

let gear = applyGearTileSelection({}, "FT", 1);
gear = applyGearTileSelection(gear, "FT", 2);
assert.deepEqual(gear.FT, [1, 2]);
gear = applyGearTileSelection(gear, "FT", 1);
assert.deepEqual(gear.FT, [2]);
gear = applyGearTileSelection(gear, "FT", 2);
assert.deepEqual(gear.FT, []);
assert.equal(applyGearTileSelection({}, "FT", 5).FT, undefined);

const bandage = applyGearTileSelection({ FT: [1] }, "B", 3);
assert.deepEqual(bandage.B, [3]);
assert.deepEqual(bandage.FT, []);

const withInj = applyGearTileSelection({ FT: [1] }, "INJ", 2);
assert.deepEqual(withInj.FT, [1]);
assert.deepEqual(withInj.INJ, [2]);

const base = emptyAssessment();
const solid = mergeAssessment({ defecation: { consistency: "solid" } }, base);
assert.equal(scoreAssessment(solid).defecationScore, -1);
const clearedDef = mergeAssessment({ defecation: null }, solid);
assert.equal(clearedDef.defecation, null);
assert.equal(scoreAssessment(clearedDef).defecationScore, 0);
assert.ok(clearedDef.fieldUpdatedAt?.defecation);

const uriOn = mergeAssessment({ urinationObserved: true }, base);
assert.equal(scoreAssessment(uriOn).urinationScore, 0);
const uriOff = mergeAssessment({ urinationObserved: false }, uriOn);
assert.equal(uriOff.urinationObserved, false);

const taped = mergeAssessment(
  {
    gear: applyGearTileSelection({}, "FT", 1),
  },
  base,
);
const newTape = scoreAssessment(taped, { fetlockPrev: { known: true, locations: [] } });
assert.equal(newTape.fetlockScore, -1);
const prevTape = scoreAssessment(taped, { fetlockPrev: { known: true, locations: [1] } });
assert.equal(prevTape.fetlockScore, 0);
const clearedFt = mergeAssessment({ gear: applyGearTileSelection(taped.gear, "FT", 1) }, taped);
assert.deepEqual(clearedFt.gear.FT, []);
assert.equal(scoreAssessment(clearedFt, { fetlockPrev: { known: false, locations: [] } }).fetlockScore, 0);

const older: Record<string, Assessment> = {
  "R1-1": {
    ...emptyAssessment(),
    defecation: { consistency: "slop" },
    urinationObserved: true,
    gear: { FT: [1, 2] },
    positive: { "Clean+": 2 },
    updatedAt: "2026-12-02T00:00:01.000Z",
    fieldUpdatedAt: {
      defecation: "2026-12-02T00:00:01.000Z",
      urinationObserved: "2026-12-02T00:00:01.000Z",
      "gear:FT": "2026-12-02T00:00:01.000Z",
      "positive:Clean+": "2026-12-02T00:00:01.000Z",
    },
  },
};
const newerClear: Record<string, Assessment> = {
  "R1-1": {
    ...emptyAssessment(),
    defecation: null,
    urinationObserved: false,
    gear: { FT: [] },
    positive: { "Clean+": 0, "Fluent+": 1 },
    updatedAt: "2026-12-02T00:00:05.000Z",
    fieldUpdatedAt: {
      defecation: "2026-12-02T00:00:05.000Z",
      urinationObserved: "2026-12-02T00:00:05.000Z",
      "gear:FT": "2026-12-02T00:00:05.000Z",
      "positive:Clean+": "2026-12-02T00:00:05.000Z",
      "positive:Fluent+": "2026-12-02T00:00:05.000Z",
    },
  },
};
const merged = mergeAssessments(older, newerClear);
assert.equal(merged["R1-1"]!.defecation, null);
assert.equal(merged["R1-1"]!.urinationObserved, false);
assert.deepEqual(merged["R1-1"]!.gear.FT, []);
assert.equal(merged["R1-1"]!.positive["Clean+"], 0);
assert.equal(merged["R1-1"]!.positive["Fluent+"], 1);

const resurrect = mergeAssessments(merged, older);
assert.equal(resurrect["R1-1"]!.defecation, null, "older remote must not restore cleared DEF");
assert.equal(resurrect["R1-1"]!.urinationObserved, false, "older remote must not restore URI");
assert.deepEqual(resurrect["R1-1"]!.gear.FT, [], "older remote must not restore FT locations");
assert.equal(resurrect["R1-1"]!.positive["Clean+"], 0);

console.log("assessment-control tests passed");
