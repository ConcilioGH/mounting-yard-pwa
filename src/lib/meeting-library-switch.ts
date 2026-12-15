import { loadAllAssessments, replaceAllAssessments } from "@/lib/db";
import { queueLanAssessments, queueLanBias } from "@/lib/lan-sync-runtime";
import { loadMeetingManifest } from "@/lib/meeting-coordination";
import {
  downloadMeetingCsv,
  loadAssessmentsArchive,
  saveAssessmentsArchive,
} from "@/lib/meeting-library-offline";
import type { MeetingLibraryEntry } from "@/lib/meeting-library-types";
import { loadRaceDayBiasStateForMeeting } from "@/lib/race-day-bias/storage";
import type { Assessment } from "@/lib/types";

/** Snapshot the active meeting before a switch so pending observations stay queued. */
export async function stashActiveMeetingBeforeSwitch(
  liveAssessments?: Record<string, Assessment>,
): Promise<void> {
  const manifest = loadMeetingManifest();
  const meetingId = manifest?.meetingId?.trim() ?? "";
  if (!meetingId) return;

  let assessments = liveAssessments;
  if (!assessments) {
    try {
      assessments = await loadAllAssessments();
    } catch {
      assessments = {};
    }
  }
  saveAssessmentsArchive(meetingId, assessments);
  queueLanAssessments(assessments);

  try {
    const { state } = loadRaceDayBiasStateForMeeting(meetingId);
    queueLanBias(state);
  } catch {
    /* bias stash is best-effort; yard pending must still be kept */
  }
}

export async function restoreAssessmentsForMeeting(
  meetingId: string,
): Promise<Record<string, Assessment>> {
  const restored = loadAssessmentsArchive(meetingId) ?? {};
  try {
    await replaceAllAssessments(restored);
  } catch {
    /* IndexedDB may be skipped on legacy Safari */
  }
  return restored;
}

export async function loadLibraryMeetingCsv(entry: MeetingLibraryEntry): Promise<string> {
  return downloadMeetingCsv(entry);
}
