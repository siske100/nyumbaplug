import { ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";

/** Appears once the page has been scrolled a good way down. */
export function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => { frame = 0; setShow(window.scrollY > 520); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);
  const toTop = () => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <button type="button" className="hp-top" data-show={show} onClick={toTop} aria-label="Back to top" tabIndex={show ? 0 : -1}>
      <ArrowUp className="size-5" aria-hidden />
    </button>
  );
}
