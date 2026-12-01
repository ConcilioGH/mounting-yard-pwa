"use strict";

function stamp(value) {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

function emptySlot() {
  return { positionCode: "", sp: "", updatedAt: "" };
}

function mergeNumberMap(local, remote, remoteNewer) {
  const left = local && typeof local === "object" ? local : {};
  const right = remote && typeof remote === "object" ? remote : {};
  const out = { ...left };
  for (const [key, value] of Object.entries(right)) {
    if (!(key in out)) {
      out[key] = value;
      continue;
    }
    if (out[key] === value) continue;
    out[key] = remoteNewer ? value : out[key];
  }
  return out;
}

function mergeGear(local, remote, remoteNewer) {
  const left = local && typeof local === "object" ? local : {};
  const right = remote && typeof remote === "object" ? remote : {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  const out = {};
  for (const key of keys) {
    if (!(key in left)) out[key] = right[key];
    else if (!(key in right)) out[key] = left[key];
    else out[key] = remoteNewer ? right[key] : left[key];
  }
  return out;
}

function pickScalar(local, remote, remoteHas, remoteNewer) {
  if (!remoteHas) return local;
  if (local === undefined && remote !== undefined) return remote;
  return remoteNewer ? remote : local;
}

function mergeAssessmentEntry(local, remote) {
  if (!local) return remote;
  if (!remote) return local;
  const lt = stamp(local.updatedAt);
  const rt = stamp(remote.updatedAt);
  const remoteNewer = rt >= lt;
  return {
    ...local,
    ...remote,
    positive: mergeNumberMap(local.positive, remote.positive, remoteNewer),
    negative: mergeNumberMap(local.negative, remote.negative, remoteNewer),
    gear: mergeGear(local.gear, remote.gear, remoteNewer),
    wet: pickScalar(local.wet, remote.wet, Object.prototype.hasOwnProperty.call(remote, "wet"), remoteNewer),
    defecation: pickScalar(
      local.defecation,
      remote.defecation,
      Object.prototype.hasOwnProperty.call(remote, "defecation"),
      remoteNewer,
    ),
    urinationObserved: pickScalar(
      local.urinationObserved,
      remote.urinationObserved,
      Object.prototype.hasOwnProperty.call(remote, "urinationObserved"),
      remoteNewer,
    ),
    fetlockTape: pickScalar(
      local.fetlockTape,
      remote.fetlockTape,
      Object.prototype.hasOwnProperty.call(remote, "fetlockTape"),
      remoteNewer,
    ),
    notes: pickScalar(local.notes, remote.notes, Object.prototype.hasOwnProperty.call(remote, "notes"), remoteNewer) ?? "",
    updatedAt: remoteNewer ? remote.updatedAt : local.updatedAt,
  };
}

function mergeAssessments(local, remote) {
  const out = { ...(local && typeof local === "object" ? local : {}) };
  for (const [key, incoming] of Object.entries(remote && typeof remote === "object" ? remote : {})) {
    out[key] = mergeAssessmentEntry(out[key], incoming);
  }
  return out;
}

function mergeSlot(local, remote) {
  const left = local ?? emptySlot();
  const right = remote ?? emptySlot();
  const lt = stamp(left.updatedAt);
  const rt = stamp(right.updatedAt);
  if (rt > lt) return right;
  if (lt > rt) return left;
  if (!lt && !rt) {
    return {
      positionCode: String(left.positionCode ?? "").trim() || String(right.positionCode ?? ""),
      sp: String(left.sp ?? "").trim() || String(right.sp ?? ""),
      updatedAt: left.updatedAt || right.updatedAt || "",
    };
  }
  return left;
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
};
