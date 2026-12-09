import { animate, motion, useInView, useReducedMotion, type Variants } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";

export const EASE = [0.22, 1, 0.36, 1] as const;

export const riseIn: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } },
};

export const stagger = (gap = 0.06, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: gap, delayChildren: delay } },
});

/** A group whose direct <Item> children rise in one after another. */
export function Stagger({ children, className, gap = 0.06, delay = 0 }: { children: ReactNode; className?: string; gap?: number; delay?: number }) {
  const reduce = useReducedMotion();
  return <motion.div className={className} variants={stagger(gap, delay)} initial={reduce ? "show" : "hidden"} animate="show">{children}</motion.div>;
}

export function StaggerList({ children, className, gap = 0.05, delay = 0 }: { children: ReactNode; className?: string; gap?: number; delay?: number }) {
  const reduce = useReducedMotion();
  return <motion.ul className={className} variants={stagger(gap, delay)} initial={reduce ? "show" : "hidden"} animate="show">{children}</motion.ul>;
}

export function Item({ children, className }: { children: ReactNode; className?: string }) {
  return <motion.div className={className} variants={riseIn}>{children}</motion.div>;
}

export function ItemLi({ children, className }: { children: ReactNode; className?: string }) {
  return <motion.li className={className} variants={riseIn}>{children}</motion.li>;
}

/** The page content fades and lifts when the route changes. */
export function PageTransition({ children, routeKey }: { children: ReactNode; routeKey: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div key={routeKey} initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.38, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** Counts up to a number (or a formatted value) once it scrolls into view. */
export function AnimatedNumber({ value, format = (n: number) => Math.round(n).toLocaleString("en-KE"), duration = 0.9, className }: { value: number; format?: (n: number) => string; duration?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -10% 0px" });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const previous = useRef(0);

  useEffect(() => {
    if (reduce) { setShown(value); return; }
    if (!inView) return;
    const controls = animate(previous.current, value, { duration, ease: EASE, onUpdate: (n) => setShown(n) });
    previous.current = value;
    return () => controls.stop();
  }, [value, inView, reduce, duration]);

  return <span ref={ref} className={className}>{format(shown)}</span>;
}
