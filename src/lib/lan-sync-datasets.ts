import type { MeetingManifest } from "@/lib/meeting-coordination";
import { buildMeetingDatasetFilename } from "@/lib/meeting-export";
import { loadLanSyncConfig, pullMeetingFileFromLanSync, pushExportToLanSync } from "@/lib/lan-sync-client";
import {
  loadRaceDayBiasStateForMeeting,
  saveRaceDayBiasStateForMeeting,
} from "@/lib/race-day-bias/storage";
import type { RaceDayBiasState } from "@/lib/race-day-bias/types";
import {
  loadResultedSpStateForMeeting,
  saveResultedSpStateForMeeting,
} from "@/lib/resulted-sp/storage";
import type { ResultedSpMeetingState } from "@/lib/resulted-sp/types";
import { mergeBiasState, mergeResultedSpState } from "@/lib/lan-sync-merge";

function folderPath(manifest: MeetingManifest | null | undefined): string {
  return manifest?.meetingFolderPath?.trim() ?? "";
}

export async function pushBiasDataset(
  manifest: MeetingManifest | null | undefined,
  state?: RaceDayBiasState,
): Promise<void> {
  const folder = folderPath(manifest);
  if (!folder || !loadLanSyncConfig()) return;
  const meetingId = manifest?.meetingId?.trim() ?? "";
  const payload = state ?? (meetingId ? loadRaceDayBiasStateForMeeting(meetingId).state : null);
  if (!payload) return;
  await pushExportToLanSync({
    folderPath: folder,
    filename: buildMeetingDatasetFilename("race-day-bias", manifest ?? null),
    content: JSON.stringify(payload),
  });
}

export async function pushResultedSpDataset(
  manifest: MeetingManifest | null | undefined,
  state?: ResultedSpMeetingState,
): Promise<void> {
  const folder = folderPath(manifest);
  if (!folder || !loadLanSyncConfig()) return;
  const meetingId = manifest?.meetingId?.trim() ?? state?.meetingId?.trim() ?? "";
  const payload = state ?? (meetingId ? loadResultedSpStateForMeeting(meetingId) : null);
  if (!payload) return;
  await pushExportToLanSync({
    folderPath: folder,
    filename: buildMeetingDatasetFilename("resulted-sp", manifest ?? null),
    content: JSON.stringify(payload),
  });
}

export async function pullBiasAndSpFromLaptop(manifest: MeetingManifest | null | undefined): Promise<{
  bias?: RaceDayBiasState;
  resultedSp?: ResultedSpMeetingState;
}> {
  const folder = folderPath(manifest);
  const meetingId = manifest?.meetingId?.trim() ?? "";
  if (!folder || !meetingId || !loadLanSyncConfig()) return {};
  const out: { bias?: RaceDayBiasState; resultedSp?: ResultedSpMeetingState } = {};

  const biasFile = await pullMeetingFileFromLanSync(
    `${folder}/${buildMeetingDatasetFilename("race-day-bias", manifest ?? null)}`,
  );
  if (biasFile.ok && biasFile.content) {
    try {
      const remote = JSON.parse(biasFile.content) as RaceDayBiasState;
      const merged = mergeBiasState(loadRaceDayBiasStateForMeeting(meetingId).state, remote);
      if (merged) {
        saveRaceDayBiasStateForMeeting(meetingId, merged);
        out.bias = merged;
      }
    } catch {
      /* ignore malformed laptop copy */
    }
  }

  const spFile = await pullMeetingFileFromLanSync(`${folder}/${buildMeetingDatasetFilename("resulted-sp", manifest ?? null)}`);
  if (spFile.ok && spFile.content) {
    try {
      const remote = JSON.parse(spFile.content) as ResultedSpMeetingState;
      const merged = mergeResultedSpState(loadResultedSpStateForMeeting(meetingId), remote);
      saveResultedSpStateForMeeting(merged);
      out.resultedSp = merged;
    } catch {
      /* ignore malformed laptop copy */
    }
  }

  return out;
}
