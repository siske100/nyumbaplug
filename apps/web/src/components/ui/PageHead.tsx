import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE } from "@/components/dash/motion";

export function PageHead({ title, sub, action, eyebrow }: { title: string; sub?: string; action?: ReactNode; eyebrow?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.header className="flex min-w-0 flex-wrap items-start justify-between gap-3 sm:items-end" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }}>
      <div className="min-w-0">
        {eyebrow && <p className="hp-eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="text-2xl sm:text-3xl">{title}</h1>
        {sub && <p className="mt-1.5 max-w-2xl text-sm text-graphite-300 sm:text-base">{sub}</p>}
      </div>
      {action}
    </motion.header>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <p role="alert" className="text-sm text-danger">{error instanceof Error ? error.message : "Something went wrong. Please try again."}</p>;
}
