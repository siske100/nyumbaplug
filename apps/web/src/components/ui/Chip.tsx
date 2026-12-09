import type { ReactNode } from "react";

const tones = ["neutral", "ember", "ok", "danger"] as const;

export function Chip({ tone = "neutral", children }: { tone?: (typeof tones)[number]; children: ReactNode }) {
  return <span className="hp-pill" data-tone={tone}>{children}</span>;
}
