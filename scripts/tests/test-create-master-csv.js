"use strict";

const assert = require("node:assert/strict");
const {
  mergeRows,
  validateSpeedproxyMeeting,
  applyOfficialCurrentGear,
  applyPreviousFetlockTape,
  extractFtLocationsFromGearJson,
  raceWornEarMuffs,
} = require("../create-master-csv.js");

assert.equal(raceWornEarMuffs("Ear Muffs (Pre-Race Only) ON"), false);
assert.equal(raceWornEarMuffs("Ear Muffs ON"), true);

const meta = new Map([["1", { distance: "1400m" }]]);
const field = [{ race_no: "1", no: "1", horse: "Current Horse", distance: "1400m" }];
const staleProxy = [{ race_no: "1", no: "1", horse: "Old Horse", w_ir: "2.1" }];

assert.throws(
  () => validateSpeedproxyMeeting(field, staleProxy, new Map([["1", { distance: "1200m" }]])),
  /race-distance validation failed/,
);
assert.doesNotThrow(
  () => validateSpeedproxyMeeting(
    [{ race_no: "1", no: "1", horse: "Current Horse", distance: "1625m" }],
    [{ race_no: "1", no: "1", horse: "Current Horse", w_ir: "4.2" }],
    new Map([["1", { distance: "1600m" }]]),
  ),
  "legitimate 25m course-distance variants should match rounded Speedproxy distances",
);
assert.throws(
  () => validateSpeedproxyMeeting(field, staleProxy, meta),
  /field-identity validation failed/,
);

const currentProxy = [{ race_no: "1", no: "9", horse: "Current Horse", w_ir: "4.2" }];
const coverage = validateSpeedproxyMeeting(field, currentProxy, meta);
assert.equal(coverage.matched, 1);
assert.equal(coverage.withWir, 1);

const debutantField = [
  { race_no: "1", no: "1", horse: "First Debutant", distance: "1400m" },
  { race_no: "1", no: "2", horse: "Second Debutant", distance: "1400m" },
];
const debutantProxy = [
  { race_no: "1", no: "1", horse: "First Debutant", w_ir: "" },
  { race_no: "1", no: "2", horse: "Second Debutant", w_ir: "" },
];
const debutantCoverage = validateSpeedproxyMeeting(debutantField, debutantProxy, meta);
assert.equal(debutantCoverage.matched, 2, "all debutants still count as matching field identities");
assert.equal(debutantCoverage.withWir, 0, "an entire race may legitimately have no numeric w_ir");

const merged = mergeRows(field, currentProxy, meta, {}, "rosehill_gardens");
assert.equal(merged.merged[0].w_ir, "4.2", "horse identity should match even if runner number differs");

const wrongNumbered = mergeRows(field, staleProxy, meta, {}, "rosehill_gardens");
assert.equal(wrongNumbered.merged[0].w_ir, "", "same runner number must not transfer another horse's speed");

const variants = [
  { race_no: "1", no: "3", horse: "Edorado (NZ)", distance: "1400m" },
  { race_no: "1", no: "4", horse: "Fine Vintage tdson(D/A)", distance: "1400m" },
  { race_no: "1", no: "5", horse: "First Debutant", distance: "1400m" },
];
const variantsProxy = [
  { race_no: "1", no: "3", horse: "edorado", w_ir: "6.7" },
  { race_no: "1", no: "4", horse: "fine vintage", w_ir: 0 },
  { race_no: "1", no: "5", horse: "first debutant", w_ir: "NA" },
];
const variantResult = mergeRows(variants, variantsProxy, meta, {}, "canterbury");
assert.deepEqual(variantResult.merged.map((row) => row.w_ir), ["6.7", "0", ""]);
assert.equal(variantResult.missingWir[0].reason, "no source figure");
assert.equal(validateSpeedproxyMeeting(variants, variantsProxy, meta).withWir, 2);
const ambiguous = mergeRows(field, [currentProxy, { ...currentProxy, w_ir: "5" }], meta, {}, "canterbury");
assert.equal(ambiguous.merged[0].w_ir, "");
assert.equal(ambiguous.missingWir[0].reason, "unresolved Speedproxy match");

const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const gearDir = fs.mkdtempSync(path.join(os.tmpdir(), "yard-gear-"));
fs.writeFileSync(
  path.join(gearDir, "official-current-gear.json"),
  JSON.stringify({
    available: true,
    runners: [
      { raceNo: "6", runnerNo: "7", horse: "DJAPANA", horseCode: "CODE7", earMuffsWorn: true },
      { raceNo: "6", runnerNo: "6", horse: "UPWARDLY MOBILE", horseCode: "CODE6", earMuffsWorn: false },
    ],
  }),
);
const geared = applyOfficialCurrentGear(gearDir, [
  { race_no: "6", runner_no: "7", horse: "DJAPANA" },
  { race_no: "6", runner_no: "6", horse: "UPWARDLY MOBILE" },
  { race_no: "1", runner_no: "1", horse: "OTHER" },
]);
assert.equal(geared[0].ear_muffs_worn, "true");
assert.equal(geared[0].horse_code, "CODE7");
assert.equal(geared[1].ear_muffs_worn, "false");
assert.equal(geared[2].ear_muffs_worn, "unknown");
fs.rmSync(gearDir, { recursive: true, force: true });

assert.deepEqual(extractFtLocationsFromGearJson('{"FT":[3,4,5]}'), [3, 4]);
assert.deepEqual(extractFtLocationsFromGearJson('{"gear":{"FT":[1,2]}}'), [1, 2]);

const meetingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "yard-ft-"));
const prevFolder = path.join(meetingsRoot, "2026-06-03-warwick-farm");
fs.mkdirSync(prevFolder);
fs.writeFileSync(
  path.join(prevFolder, "warwick-farm_2026-06-03_mounting-yard-assessments.csv"),
  [
    "horse,horse_code,gear_json",
    'Claudel,CODEC,"{""FT"":[3,4]}"',
    "NoTapeHorse,,{}",
  ].join("\n"),
);
const laterFolder = path.join(meetingsRoot, "2026-11-01-randwick");
fs.mkdirSync(laterFolder);
fs.writeFileSync(
  path.join(laterFolder, "randwick_2026-11-01_mounting-yard-assessments.csv"),
  "horse,horse_code,gear_json\nClaudel,CODEC,\"{}\"\n",
);
const withPrev = applyPreviousFetlockTape(meetingsRoot, "2026-12-02", [
  { horse: "Claudel", horse_code: "CODEC" },
  { horse: "NoTapeHorse", horse_code: "" },
  { horse: "Unknown Horse", horse_code: "" },
]);
assert.equal(withPrev[0].fetlock_prev, "none", "later previous start with no FT wins over an older taped start");
assert.equal(withPrev[1].fetlock_prev, "none");
assert.equal(withPrev[2].fetlock_prev, "unknown");
fs.rmSync(meetingsRoot, { recursive: true, force: true });

console.log("create-master-csv validation tests passed");
