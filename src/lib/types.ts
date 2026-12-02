export type FetlockLoc = 1 | 2 | 3 | 4;
export type FetlockHistoryStatus = "previously_taped" | "not_previously_taped" | "unknown";

export type FetlockPrev = {
  /** false = no previous assessment found. */
  known: boolean;
  locations: FetlockLoc[];
};

export type FetlockTapeState = {
  locations: FetlockLoc[];
  history: Partial<Record<FetlockLoc, FetlockHistoryStatus>>;
};

export type Runner = {
  no: number;
  horse: string;
  br: number;
  trainer: string;
  jockey: string;
  odds: string;
  /** true = race-worn ear muffs, false = confirmed none, null = gear unavailable. */
  earMuffsWorn?: boolean | null;
  /** Racing Australia horsecode when available. */
  horseCode?: string;
  /** Previous-start FT history baked into the master CSV. */
  fetlockPrevKnown?: boolean;
  fetlockPrevLocations?: FetlockLoc[];
};

export type Race = {
  id: string;
  title: string;
  runners: Runner[];
};

export type GearState = {
  FT?: number[];
  B?: number[];
  /** Legacy canon bandage locations; migrated from older assessments. */
  CB?: number[];
  INJ?: number[];
};

export type WetBodyType = "light" | "medium" | "strong" | "heavy";
export type WetFeet = "small" | "average" | "big" | "soft_ground";

export type WetState = {
  bodyType?: WetBodyType;
  feet?: WetFeet;
};

export type DefecationConsistency = "solid" | "loose" | "slop";

export type DefecationState = {
  consistency: DefecationConsistency;
};

export type Assessment = {
  positive: Record<string, number>;
  negative: Record<string, number>;
  gear: GearState;
  wet?: WetState | null;
  /** Raw observation. Score comes from versioned weights, not this field. */
  defecation?: DefecationState | null;
  /** Raw observation. Currently unscored. */
  urinationObserved?: boolean | null;
  /** Current FT 1–4 plus previous-start history. Score is derived, not stored here. */
  fetlockTape?: FetlockTapeState | null;
  /** Per-factor last-write times so explicit clears are not resurrected. */
  fieldUpdatedAt?: Record<string, string>;
  notes: string;
  updatedAt: string;
};

export type AssessmentRow = Assessment & { key: string };
