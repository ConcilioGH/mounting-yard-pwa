"use strict";

function stamp(value) {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

function emptySlot() {
  return { positionCode: "", sp: "", updatedAt: "" };
}

function timesOf(entry) {
  return entry && entry.fieldUpdatedAt && typeof entry.fieldUpdatedAt === "object" ? entry.fieldUpdatedAt : {};
}

function fieldStamp(entry, key, present) {
  const explicit = stamp(timesOf(entry)[key]);
  if (explicit) return explicit;
  return present ? stamp(entry && entry.updatedAt) : 0;
}

function hasOwn(obj, key) {
  return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
}

function mergeNumberMap(local, remote, side) {
  const localMap = (side === "positive" ? local && local.positive : local && local.negative) || {};
  const remoteMap = (side === "positive" ? remote && remote.positive : remote && remote.negative) || {};
  const prefix = `${side}:`;
  const keys = new Set([
    ...Object.keys(localMap),
    ...Object.keys(remoteMap),
    ...Object.keys(timesOf(local)).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
    ...Object.keys(timesOf(remote)).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
  ]);
  const map = {};
  const times = {};
  for (const key of keys) {
    if (!key) continue;
    const fk = `${prefix}${key}`;
    const localHas = hasOwn(localMap, key);
    const remoteHas = hasOwn(remoteMap, key);
    const lf = fieldStamp(local, fk, localHas);
    const rf = fieldStamp(remote, fk, remoteHas);
    if (!lf && !rf && !localHas && !remoteHas) continue;
    const useRemote = rf >= lf;
    const winnerHas = useRemote ? remoteHas : localHas;
    const winnerVal = useRemote ? remoteMap[key] : localMap[key];
    const winnerTime = useRemote
      ? timesOf(remote)[fk] || (remoteHas ? remote.updatedAt : "")
      : timesOf(local)[fk] || (localHas ? local.updatedAt : "");
    if (winnerTime) times[fk] = winnerTime;
    map[key] = winnerHas && typeof winnerVal === "number" && Number.isFinite(winnerVal) ? winnerVal : 0;
  }
  return { map, times };
}

function mergeGear(local, remote) {
  const tiles = ["FT", "B", "CB", "INJ"];
  const localGear = (local && local.gear) || {};
  const remoteGear = (remote && remote.gear) || {};
  const gear = {};
  const times = {};
  for (const tile of tiles) {
    const fk = `gear:${tile}`;
    const localHas = hasOwn(localGear, tile);
    const remoteHas = hasOwn(remoteGear, tile);
    const lf = fieldStamp(local, fk, localHas);
    const rf = fieldStamp(remote, fk, remoteHas);
    if (!lf && !rf && !localHas && !remoteHas) continue;
    const useRemote = rf >= lf;
    const winnerHas = useRemote ? remoteHas : localHas;
    const winner = (useRemote ? remoteGear[tile] : localGear[tile]) || [];
    const winnerTime = useRemote
      ? timesOf(remote)[fk] || (remoteHas ? remote.updatedAt : "")
      : timesOf(local)[fk] || (localHas ? local.updatedAt : "");
    if (winnerTime) times[fk] = winnerTime;
    gear[tile] = winnerHas ? [...winner] : [];
  }
  return { gear, times };
}

function pickScalar(local, remote, fieldKey, localValue, remoteValue, localHas, remoteHas) {
  const lf = fieldStamp(local, fieldKey, localHas);
  const rf = fieldStamp(remote, fieldKey, remoteHas);
  if (!localHas && !remoteHas && !lf && !rf) return { value: localValue };
  const useRemote = rf >= lf;
  const winnerTime = useRemote
    ? timesOf(remote)[fieldKey] || (remoteHas ? remote.updatedAt : "")
    : timesOf(local)[fieldKey] || (localHas ? local.updatedAt : "");
  return { value: useRemote ? remoteValue : localValue, time: winnerTime || undefined };
}

function persistAssessment(assessment) {
  if (!assessment || typeof assessment !== "object") return assessment;
  return {
    ...assessment,
    positive: { ...(assessment.positive || {}) },
    negative: { ...(assessment.negative || {}) },
    gear: { ...(assessment.gear || {}) },
    wet: assessment.wet ?? null,
    defecation: assessment.defecation ?? null,
    urinationObserved: assessment.urinationObserved ?? false,
    fetlockTape: assessment.fetlockTape ?? null,
    fieldUpdatedAt: { ...(assessment.fieldUpdatedAt || {}) },
    notes: assessment.notes ?? "",
  };
}

function mergeAssessmentEntry(local, remote) {
  if (!local) return persistAssessment(remote);
  if (!remote) return persistAssessment(local);
  const positive = mergeNumberMap(local, remote, "positive");
  const negative = mergeNumberMap(local, remote, "negative");
  const gear = mergeGear(local, remote);
  const wet = pickScalar(local, remote, "wet", local.wet ?? null, remote.wet ?? null, hasOwn(local, "wet"), hasOwn(remote, "wet"));
  const defecation = pickScalar(
    local,
    remote,
    "defecation",
    local.defecation ?? null,
    remote.defecation ?? null,
    hasOwn(local, "defecation"),
    hasOwn(remote, "defecation"),
  );
  const urination = pickScalar(
    local,
    remote,
    "urinationObserved",
    local.urinationObserved ?? false,
    remote.urinationObserved ?? false,
    hasOwn(local, "urinationObserved"),
    hasOwn(remote, "urinationObserved"),
  );
  const fetlockTape = pickScalar(
    local,
    remote,
    "fetlockTape",
    local.fetlockTape ?? null,
    remote.fetlockTape ?? null,
    hasOwn(local, "fetlockTape"),
    hasOwn(remote, "fetlockTape"),
  );
  const notes = pickScalar(
    local,
    remote,
    "notes",
    local.notes ?? "",
    remote.notes ?? "",
    hasOwn(local, "notes"),
    hasOwn(remote, "notes"),
  );
  const remoteNewer = stamp(remote.updatedAt) >= stamp(local.updatedAt);
  const fieldUpdatedAt = {
    ...timesOf(local),
    ...timesOf(remote),
    ...positive.times,
    ...negative.times,
    ...gear.times,
  };
  if (wet.time) fieldUpdatedAt.wet = wet.time;
  if (defecation.time) fieldUpdatedAt.defecation = defecation.time;
  if (urination.time) fieldUpdatedAt.urinationObserved = urination.time;
  if (fetlockTape.time) fieldUpdatedAt.fetlockTape = fetlockTape.time;
  if (notes.time) fieldUpdatedAt.notes = notes.time;
  return persistAssessment({
    positive: positive.map,
    negative: negative.map,
    gear: gear.gear,
    wet: wet.value ?? null,
    defecation: defecation.value ?? null,
    urinationObserved: urination.value ?? false,
    fetlockTape: fetlockTape.value ?? null,
    notes: String(notes.value ?? ""),
    fieldUpdatedAt,
    updatedAt: remoteNewer ? remote.updatedAt : local.updatedAt,
  });
}

function mergeAssessments(local, remote) {
  const out = { ...(local && typeof local === "object" ? local : {}) };
  for (const [key, incoming] of Object.entries(remote && typeof remote === "object" ? remote : {})) {
    out[key] = mergeAssessmentEntry(out[key], incoming);
  }
  return out;
}

function text(value) {
  return String(value ?? "").trim();
}

function pickIndependentField(localValue, remoteValue, localAt, remoteAt) {
  const lt = stamp(localAt);
  const rt = stamp(remoteAt);
  if (rt !== lt) {
    const useRemote = rt > lt;
    return {
      value: useRemote ? remoteValue : localValue,
      time: String((useRemote ? remoteAt : localAt) || ""),
    };
  }
  return { value: localValue || remoteValue, time: String(localAt || remoteAt || "") };
}

function positionStamp(slot) {
  if (!slot) return "";
  return slot.positionCodeUpdatedAt || (text(slot.positionCode) ? slot.updatedAt || "" : "");
}

function spStamp(slot) {
  if (!slot) return "";
  return slot.spUpdatedAt || (text(slot.sp) ? slot.updatedAt || "" : "");
}

function mergeSlot(local, remote) {
  const left = local ?? emptySlot();
  const right = remote ?? emptySlot();
  const position = pickIndependentField(
    text(left.positionCode),
    text(right.positionCode),
    positionStamp(left),
    positionStamp(right),
  );
  const sp = pickIndependentField(text(left.sp), text(right.sp), spStamp(left), spStamp(right));
  const updatedAt =
    stamp(left.updatedAt) >= stamp(right.updatedAt)
      ? left.updatedAt || sp.time || position.time
      : right.updatedAt || sp.time || position.time;
  const slot = { positionCode: position.value, sp: sp.value };
  if (position.time) slot.positionCodeUpdatedAt = position.time;
  if (sp.time) slot.spUpdatedAt = sp.time;
  if (updatedAt) slot.updatedAt = updatedAt;
  return slot;
}

function mergeBiasRace(local, remote) {
  if (!local) return remote;
  if (!remote) return local;
  return {
    ...local,
    ...remote,
    raceNo: local.raceNo || remote.raceNo,
    first: mergeSlot(local.first, remote.first),
    second: mergeSlot(local.second, remote.second),
    third: mergeSlot(local.third, remote.third),
    fourth: mergeSlot(local.fourth, remote.fourth),
    updatedAt: stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote.updatedAt : local.updatedAt,
  };
}

function mergeBiasState(local, remote) {
  if (!local) return remote ?? null;
  if (!remote) return local;
  const byNo = new Map();
  for (const race of local.races || []) byNo.set(String(race.raceNo), race);
  for (const race of remote.races || []) {
    const key = String(race.raceNo);
    byNo.set(key, mergeBiasRace(byNo.get(key), race));
  }
  const races = [...byNo.values()].sort((a, b) =>
    String(a.raceNo).localeCompare(String(b.raceNo), undefined, { numeric: true }),
  );
  const updatedAt =
    stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote.updatedAt : local.updatedAt;
  return { ...local, ...remote, races, updatedAt };
}

function newerSpRace(local, remote) {
  if (!local) return remote;
  if (!remote) return local;
  const localAt = stamp(local.importedAt || local.lastCheckedAt || local.updatedAt);
  const remoteAt = stamp(remote.importedAt || remote.lastCheckedAt || remote.updatedAt);
  if (remote.status === "imported" && local.status !== "imported") return remote;
  if (local.status === "imported" && remote.status !== "imported" && remoteAt <= localAt) return local;
  return remoteAt >= localAt ? remote : local;
}

function mergeResultedSpState(local, remote) {
  if (!local) return remote ?? null;
  if (!remote) return local;
  const races = { ...(local.races || {}) };
  for (const [raceNo, race] of Object.entries(remote.races || {})) {
    races[raceNo] = newerSpRace(races[raceNo], race);
  }
  const updatedAt =
    stamp(remote.updatedAt) >= stamp(local.updatedAt) ? remote.updatedAt : local.updatedAt;
  return { ...local, ...remote, races, updatedAt };
}

function emptyLiveDoc(meetingId) {
  return {
    meetingId: meetingId || "",
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    assessments: {},
    bias: null,
    resultedSp: null,
    lastWriter: null,
  };
}

function assessmentObservations(assessment) {
  const persisted = persistAssessment(assessment);
  return {
    positive: persisted.positive,
    negative: persisted.negative,
    gear: persisted.gear,
    wet: persisted.wet ?? null,
    defecation: persisted.defecation ?? null,
    urinationObserved: persisted.urinationObserved ?? false,
    fetlockTape: persisted.fetlockTape ?? null,
    notes: persisted.notes ?? "",
  };
}

function canonicalizeAssessments(assessments) {
  const out = {};
  for (const [key, value] of Object.entries(assessments && typeof assessments === "object" ? assessments : {})) {
    out[key] = assessmentObservations(value);
  }
  return out;
}

function biasObservations(bias) {
  if (!bias || typeof bias !== "object") return null;
  return {
    meetingLabel: bias.meetingLabel || "",
    races: (bias.races || []).map((race) => ({
      raceNo: String(race.raceNo || ""),
      first: { positionCode: text(race.first && race.first.positionCode), sp: text(race.first && race.first.sp) },
      second: { positionCode: text(race.second && race.second.positionCode), sp: text(race.second && race.second.sp) },
      third: { positionCode: text(race.third && race.third.positionCode), sp: text(race.third && race.third.sp) },
      fourth: { positionCode: text(race.fourth && race.fourth.positionCode), sp: text(race.fourth && race.fourth.sp) },
    })),
  };
}

function resultedSpObservations(sp) {
  if (!sp || typeof sp !== "object") return null;
  const races = {};
  for (const [raceNo, race] of Object.entries(sp.races || {})) {
    races[raceNo] = {
      status: race && race.status,
      runners: race && race.runners,
      source: race && race.source,
      importedAt: race && race.importedAt,
    };
  }
  return { meetingId: sp.meetingId || "", races };
}

function livePayloadFingerprint(doc) {
  return JSON.stringify({
    meetingId: String(doc?.meetingId || ""),
    assessments: canonicalizeAssessments(doc && doc.assessments),
    bias: biasObservations(doc && doc.bias),
    resultedSp: resultedSpObservations(doc && doc.resultedSp),
  });
}

function mergeLiveDoc(existing, incoming) {
  const base = existing && typeof existing === "object" ? existing : emptyLiveDoc(incoming?.meetingId);
  const next = {
    ...base,
    meetingId: String(incoming?.meetingId || base.meetingId || "").trim(),
    assessments: base.assessments || {},
    bias: base.bias ?? null,
    resultedSp: base.resultedSp ?? null,
  };
  if (incoming && Object.prototype.hasOwnProperty.call(incoming, "assessments") && incoming.assessments) {
    next.assessments = mergeAssessments(next.assessments, incoming.assessments);
  }
  if (incoming && Object.prototype.hasOwnProperty.call(incoming, "bias") && incoming.bias) {
    next.bias = mergeBiasState(next.bias, incoming.bias);
  }
  if (incoming && Object.prototype.hasOwnProperty.call(incoming, "resultedSp") && incoming.resultedSp) {
    next.resultedSp = mergeResultedSpState(next.resultedSp, incoming.resultedSp);
  }
  if (livePayloadFingerprint(base) === livePayloadFingerprint(next) && Number(base.revision || 0) > 0) {
    return base;
  }
  next.revision = Number(base.revision || 0) + 1;
  next.updatedAt = new Date().toISOString();
  next.lastWriter = incoming?.lastWriter || incoming?.deviceId
    ? { deviceId: incoming.deviceId || incoming.lastWriter?.deviceId || "", at: next.updatedAt }
    : base.lastWriter;
  return next;
}

module.exports = {
  stamp,
  mergeAssessments,
  mergeBiasState,
  mergeResultedSpState,
  mergeLiveDoc,
  emptyLiveDoc,
  livePayloadFingerprint,
};
