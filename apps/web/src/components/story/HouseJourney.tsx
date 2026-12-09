import { useState, type ReactNode } from "react";
import { motion, useMotionValueEvent, useReducedMotion, useTransform, type MotionValue } from "framer-motion";
import { House3D } from "./House3D";
import { Reveal, useIsDesktop, useSectionProgress } from "./motion";

export interface JourneyChapter { id?: string; eyebrow: string; title: string; body: ReactNode }

function Slide({ chapter, i, n, progress, still }: { chapter: JourneyChapter; i: number; n: number; progress: MotionValue<number>; still: boolean }) {
  const a = i / n, b = (i + 1) / n, pad = 0.06;
  const opacity = useTransform(progress, i === 0 ? [0, b - pad, b] : i === n - 1 ? [a, a + pad, 1] : [a, a + pad, b - pad, b], i === 0 ? [1, 1, 0] : i === n - 1 ? [0, 1, 1] : [0, 1, 1, 0]);
  const y = useTransform(progress, i === 0 ? [b - pad, b] : [a, a + pad, ...(i === n - 1 ? [] : [b - pad, b])], i === 0 ? [0, -18] : i === n - 1 ? [18, 0] : [18, 0, 0, -18]);
  return (
    <motion.div className="absolute inset-0 grid content-center gap-4" style={still ? undefined : { opacity, y }}>
      <p className="story-eyebrow">{chapter.eyebrow}</p>
      <h2 className="text-[clamp(2rem,3.6vw,3.2rem)]">{chapter.title}</h2>
      <div className="story-prose max-w-lg">{chapter.body}</div>
    </motion.div>
  );
}

/**
 * A house that turns as you scroll and switches on one window per chapter. On a large screen the house stays pinned while the chapters
 * take turns beside it. On a phone the chapters simply stack, one after another, with the house above.
 */
export function HouseJourney({ chapters, tone = "wine", label }: { chapters: JourneyChapter[]; tone?: "wine" | "ink" | "clay"; label: string }) {
  const desktop = useIsDesktop();
  const reduce = useReducedMotion();
  const { ref, progress } = useSectionProgress();
  const n = chapters.length;
  const [cur, setCur] = useState(0);
  useMotionValueEvent(progress, "change", (v) => setCur(Math.min(n - 1, Math.max(0, Math.floor(v * n)))));
  // The house has three windows, so they come on in thirds of the story.
  const lit = Math.min(3, Math.floor((cur * 3) / n) + 1);

  if (!desktop || reduce) {
    return (
      <div className="story-wrap grid gap-12 py-16" role="region" aria-label={label}>
        <div className="grid place-items-center"><House3D tone={tone} lit={3} /></div>
        {chapters.map((c, i) => (
          <Reveal key={c.eyebrow} className="grid gap-3">
            {c.id && <span id={c.id} className="-mt-24 block pt-24" />}
            <p className="story-eyebrow">{c.eyebrow}</p>
            <h2 className="text-3xl">{c.title}</h2>
            <div className="story-prose">{c.body}</div>
            <span className="sr-only">Chapter {i + 1} of {n}</span>
          </Reveal>
        ))}
      </div>
    );
  }
  return (
    <div ref={ref} className="relative" style={{ height: `${n * 88}vh` }} role="region" aria-label={label}>
      {chapters.map((c, i) => c.id ? <span key={c.id} id={c.id} aria-hidden className="absolute block h-px w-px" style={{ top: `${(i / n) * 100}%` }} /> : null)}
      <div className="sticky top-0 grid h-screen items-center">
        <div className="story-wrap grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-10">
          <div className="relative h-[26rem]">
            {chapters.map((c, i) => <Slide key={c.eyebrow} chapter={c} i={i} n={n} progress={progress} still={false} />)}
          </div>
          <div className="relative grid place-items-center">
            <House3D progress={progress} lit={lit} tone={tone} spin={[-48, 34]} style={{ transform: "scale(1.2)" }} />
            <div aria-hidden className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-2">
              {chapters.map((c, i) => <span key={c.eyebrow} className="h-1 w-8 rounded-full transition-colors duration-500" style={{ background: i <= cur ? "var(--s-wine)" : "var(--s-line)" }} />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
