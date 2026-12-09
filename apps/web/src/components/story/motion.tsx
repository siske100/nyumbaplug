import { useEffect, useRef, useState, type ElementType, type ReactNode } from "react";
import { motion, useReducedMotion, useScroll, useSpring } from "framer-motion";

/** True on screens wide enough for the pinned, scroll-driven layouts. Phones get the same content stacked, with no pinning. */
export function useIsDesktop() {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const q = window.matchMedia("(min-width: 1024px)");
    const f = () => setOn(q.matches);
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  return on;
}

/** Fades and lifts its content once, as it enters the viewport. With reduced motion it simply shows. */
export function Reveal({ children, delay = 0, y = 26, className, as = "div" }: { children: ReactNode; delay?: number; y?: number; className?: string; as?: "div" | "li" | "p" | "article" }) {
  const reduce = useReducedMotion();
  const M = motion[as] as ElementType;
  if (reduce) return <M className={className}>{children}</M>;
  return (
    <M className={className} initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      transition={{ duration: 0.8, delay, ease: [0.22, 1, 0.36, 1] }}>{children}</M>
  );
}

/** A headline whose words rise into place one after another. */
export function Words({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  const words = text.split(" ");
  return (
    <span className={className} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} aria-hidden className="inline-block overflow-hidden pb-[0.12em] align-bottom">
          <motion.span className="inline-block" initial={reduce ? false : { y: "105%" }} animate={{ y: 0 }} transition={{ duration: 0.9, delay: 0.08 * i, ease: [0.22, 1, 0.36, 1] }}>{w}{i < words.length - 1 ? "\u00a0" : ""}</motion.span>
        </span>
      ))}
    </span>
  );
}

/** A hairline across the top of the screen showing how far down the page you are. */
export function ReadingBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 140, damping: 28, restDelta: 0.001 });
  return <motion.div aria-hidden className="story-progress" style={{ scaleX }} />;
}

/** Scroll progress (0 to 1) of one tall element passing through the viewport. */
export function useSectionProgress() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  return { ref, progress: scrollYProgress };
}
