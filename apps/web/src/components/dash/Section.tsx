import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Panel } from "@/components/ui/Panel";

/** A bordered section with a title and an optional action on the right. */
export function Section({ eyebrow, title, action, children, className, id }: { eyebrow?: string; title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <Panel id={id} className={cn("min-w-0 scroll-mt-24 p-4 sm:p-5", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-base font-bold sm:text-lg">{title}</h2>
          {eyebrow && <p className="hp-eyebrow">{eyebrow}</p>}
        </div>
        {action}
      </div>
      {children}
    </Panel>
  );
}

/** The heading block at the top of a dashboard page. */
export function Hero({ eyebrow, title, sub, photo, actions }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; photo?: boolean; actions?: ReactNode }) {
  return (
    <Panel tone="hero" className="hp-hero">
      {photo && <div className="hp-hero-photo" style={{ backgroundImage: "url('/apartment-building.jpg')" }} aria-hidden />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <p className="hp-eyebrow text-[var(--hp-accent)]">{eyebrow}</p>}
          <h2 className="mt-1.5 text-2xl sm:text-4xl">{title}</h2>
          {sub && <p className="mt-2 max-w-2xl text-sm text-[var(--hp-text-2)] sm:text-base">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </Panel>
  );
}

/** An empty list message. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[var(--hp-radius-sm)] border border-dashed border-[var(--hp-border-strong)] p-4 text-sm text-[var(--hp-text-3)]">{children}</p>;
}
