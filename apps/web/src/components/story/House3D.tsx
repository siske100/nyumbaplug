import type { CSSProperties } from "react";
import { motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "framer-motion";

const WINDOWS = [
  { face: "front", style: { left: "14%", top: "20%" } },
  { face: "front", style: { right: "14%", top: "20%" } },
  { face: "right", style: { left: "40%", top: "24%" } },
] as const;

/**
 * A house built from CSS planes, turned by the page's scroll. `progress` (0 to 1) sets the angle; `lit` is how many of its windows are on.
 * Without progress, or with reduced motion, it holds still at a three-quarter view.
 */
export function House3D({ progress, lit = 0, tone = "wine", spin = [-42, 28], className, style }: {
  progress?: MotionValue<number>; lit?: number; tone?: "wine" | "ink" | "clay"; spin?: [number, number]; className?: string; style?: CSSProperties;
}) {
  const reduce = useReducedMotion();
  const still = useMotionValue(0);
  const turn = useTransform(progress ?? still, [0, 1], spin);
  const angle = progress && !reduce ? turn : (spin[0] + spin[1]) / 2 - 8;
  const win = (face: "front" | "right") => WINDOWS.map((w, i) => w.face === face ? <i key={i} className="win3d" data-lit={lit > i} style={w.style} /> : null);
  return (
    <div className={`h3d ${className ?? ""}`} data-tone={tone} style={style} aria-hidden>
      <motion.div className="h3d-scene" style={{ rotateX: -15, rotateY: angle, transformStyle: "preserve-3d" }}>
        <div className="h3d-ground" />
        <div className="f-back" />
        <div className="f-left" />
        <div className="g-left" />
        <div className="f-right">{win("right")}</div>
        <div className="g-right" />
        <div className="f-front">{win("front")}<span className="door3d" /></div>
        <div className="r-back" />
        <div className="r-front" />
      </motion.div>
    </div>
  );
}
