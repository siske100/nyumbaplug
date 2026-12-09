import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { useCursorField } from "@/components/motion/useCursorField";

/** hero: the one memorable panel per screen (it also carries the cursor light). default: working surfaces. quiet: lists inside panels.
 *  interactive: the card lifts a little on hover; use it on cards that are links. */
export function Panel({ tone = "default", interactive, className, ...rest }: HTMLAttributes<HTMLDivElement> & { tone?: "hero" | "default" | "quiet"; interactive?: boolean }) {
  const ref = useCursorField<HTMLDivElement>();
  return <div ref={tone === "hero" ? ref : undefined} className={cn("hp-reveal", tone === "hero" ? "glass glass-hero cursor-field cursor-glow" : tone === "quiet" ? "glass-quiet" : "glass", interactive && "hp-card-interactive", className)} {...rest} />;
}
