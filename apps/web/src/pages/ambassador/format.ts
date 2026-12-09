/** 600 -> "6%", 750 -> "7.5%" */
export const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 === 0 ? 0 : 1)}%`;

export const STAGE_LABEL: Record<string, string> = {
  setting_up: "Setting up", verified: "Verified", trial: "Free trial", paying: "Paying", lapsed: "Lapsed", trial_ended: "Trial ended",
};
export const TIERS: { from: number; bp: number; label: string }[] = [
  { from: 1, bp: 600, label: "1 to 19 clients" }, { from: 20, bp: 700, label: "20 to 49 clients" },
  { from: 50, bp: 800, label: "50 to 99 clients" }, { from: 100, bp: 1000, label: "100 or more clients" },
];
