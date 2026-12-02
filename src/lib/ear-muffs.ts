/** True only for race-worn Ear Muffs. Ear Muffs (Pre-Race Only) is ignored. */
export function raceWornEarMuffs(gearText: string | null | undefined): boolean {
  const stripped = String(gearText ?? "").replace(/ear muffs\s*\(\s*pre-race only\s*\)/gi, " ");
  return /ear muffs/i.test(stripped);
}
