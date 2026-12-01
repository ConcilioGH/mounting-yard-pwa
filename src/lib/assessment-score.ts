import type { Assessment, DefecationConsistency, DefecationState, FetlockTapeState, Runner } from "./types";
import { deriveFetlockTape, fetlockPrevFromRunner } from "./fetlock";

/** Bump when weights change. Observations stay on the assessment unchanged. */
export const SCORE_WEIGHTS_VERSION = 1 as const;

export const SCORE_WEIGHTS = {
  version: SCORE_WEIGHTS_VERSION,
  defecation: {
    solid: -1,
    loose: -1,
    slop: -2,
  },
  urinationObserved: 0,
  earMuffsWorn: -1,
  /** Unknown or not previously taped fetlock. Previously taped is 0. */
  fetlockNewTape: -1,
} as const;

export const DEFECATION_CONSISTENCIES = ["solid", "loose", "slop"] as const satisfies readonly DefecationConsistency[];

export const DEFECATION_OPTIONS: { value: DefecationConsistency; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "loose", label: "Loose" },
  { value: "slop", label: "Slop" },
];

const CONSISTENCY_SET = new Set<string>(DEFECATION_CONSISTENCIES);

export function defecationLabel(consistency: DefecationConsistency | undefined): string {
  return DEFECATION_OPTIONS.find((o) => o.value === consistency)?.label ?? "";
}

export function normalizeDefecationFromStorage(raw: unknown): DefecationState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const consistency = (raw as { consistency?: unknown }).consistency;
  if (typeof consistency !== "string" || !CONSISTENCY_SET.has(consistency)) return undefined;
  return { consistency: consistency as DefecationConsistency };
}

export function normalizeUrinationObserved(raw: unknown): boolean | undefined {
  if (raw === true) return true;
  if (raw === false) return false;
  return undefined;
}

export function defecationWeight(consistency: DefecationConsistency | undefined): number {
  if (!consistency) return 0;
  return SCORE_WEIGHTS.defecation[consistency];
}

export type ScoreContext = {
  earMuffsWorn?: boolean | null;
  fetlockPrev?: ReturnType<typeof fetlockPrevFromRunner>;
  runner?: Runner | null;
};

export type AssessmentScore = {
  pos: number;
  neg: number;
  net: number;
  factorPos: number;
  factorNeg: number;
  defecationScore: number;
  urinationScore: number;
  earMuffsScore: number;
  fetlockScore: number;
  weightsVersion: typeof SCORE_WEIGHTS_VERSION;
};

function factorTotals(a: Assessment | undefined) {
  const factorPos = a
    ? Object.values(a.positive).reduce((sum, v) => sum + Math.max(0, v ?? 0), 0)
    : 0;
  const factorNeg = a
    ? Object.values(a.negative).reduce((sum, v) => sum + Math.abs(Math.min(0, v ?? 0)), 0)
    : 0;
  return { factorPos, factorNeg };
}

/** true/false when known. null = gear feed said unknown. undefined = field absent. */
export function parseEarMuffsWorn(raw: unknown): boolean | null | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim().toLowerCase();
  if (!value) return undefined;
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;
  return null;
}

export function fetlockTapeScore(tape: FetlockTapeState | undefined): number {
  if (!tape) return 0;
  let score = 0;
  for (const loc of tape.locations) {
    if (tape.history[loc] === "previously_taped") continue;
    score += SCORE_WEIGHTS.fetlockNewTape;
  }
  return score;
}

export function scoreAssessment(a: Assessment | undefined, ctx?: ScoreContext): AssessmentScore {
  const { factorPos, factorNeg } = factorTotals(a);
  const defecationScore = defecationWeight(a?.defecation?.consistency);
  const urinationScore = a?.urinationObserved ? SCORE_WEIGHTS.urinationObserved : 0;
  const earMuffsScore = ctx?.earMuffsWorn === true ? SCORE_WEIGHTS.earMuffsWorn : 0;
  const prev = ctx?.fetlockPrev ?? fetlockPrevFromRunner(ctx?.runner);
  const fetlockScore = fetlockTapeScore(deriveFetlockTape(a?.gear, prev));
  const extras = [defecationScore, urinationScore, earMuffsScore, fetlockScore];
  const extraNeg = extras.reduce((sum, v) => sum + Math.abs(Math.min(0, v)), 0);
  const extraPos = extras.reduce((sum, v) => sum + Math.max(0, v), 0);
  return {
    factorPos,
    factorNeg,
    defecationScore,
    urinationScore,
    earMuffsScore,
    fetlockScore,
    pos: factorPos + extraPos,
    neg: factorNeg + extraNeg,
    net: factorPos - factorNeg + extras.reduce((sum, v) => sum + v, 0),
    weightsVersion: SCORE_WEIGHTS.version,
  };
}
