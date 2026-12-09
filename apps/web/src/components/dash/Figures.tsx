import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A ruled strip of numbers. With `lead`, the first figure takes the full width and is set large. */
export function Figures({ children, lead, className }: { children: ReactNode; lead?: boolean; className?: string }) {
  return <div className={cn("hp-figures", className)} data-lead={lead ? "" : undefined}>{children}</div>;
}
