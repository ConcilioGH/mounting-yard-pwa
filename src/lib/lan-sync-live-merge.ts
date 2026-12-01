import type { Assessment } from "@/lib/types";

function stamp(value: unknown): number {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : 0;
}

function mergeNumberMap(
  local: Record<string, number> | undefined,
  remote: Record<string, number> | undefined,
  remoteNewer: boolean,
): Record<string, number> {
  const left = local ?? {};
  const right = remote ?? {};
  const out: Record<string, number> = { ...left };
  for (const [key, value] of Object.entries(right)) {
    if (!(key in out) || out[key] === value) {
      out[key] = value;
      continue;
    }
    out[key] = remoteNewer ? value : out[key]!;
  }
  return out;
}

export function mergeAssessments(
  local: Record<string, Assessment> | undefined,
  remote: Record<string, Assessment> | undefined,
): Record<string, Assessment> {
  const out: Record<string, Assessment> = { ...(local ?? {}) };
  for (const [key, incoming] of Object.entries(remote ?? {})) {
    const existing = out[key];
    if (!existing) {
      out[key] = incoming;
      continue;
    }
    const remoteNewer = stamp(incoming.updatedAt) >= stamp(existing.updatedAt);
    out[key] = {
      ...existing,
      ...incoming,
      positive: mergeNumberMap(existing.positive, incoming.positive, remoteNewer),
      negative: mergeNumberMap(existing.negative, incoming.negative, remoteNewer),
      gear: remoteNewer ? { ...existing.gear, ...incoming.gear } : { ...incoming.gear, ...existing.gear },
      notes: remoteNewer ? incoming.notes : existing.notes,
      updatedAt: remoteNewer ? incoming.updatedAt : existing.updatedAt,
    };
  }
  return out;
}
