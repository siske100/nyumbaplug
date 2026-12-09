import { useEffect } from "react";

/**
 * Blocks marked .hp-reveal that start below the fold stay hidden until they scroll into view, once.
 * Anything already on screen is left alone, so nothing flashes on load. Honours reduced motion.
 */
export function useScrollReveal(routeKey?: string) {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const seen = new WeakSet<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.removeAttribute("data-pending");
        observer.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });

    const hold = (el: Element) => {
      if (seen.has(el)) return;
      seen.add(el);
      if (el.getBoundingClientRect().top < window.innerHeight * 0.95) return;
      el.classList.add("hp-reveal");
      el.setAttribute("data-pending", "");
      observer.observe(el);
    };
    const scan = (root: ParentNode) => root.querySelectorAll(".hp-reveal, main section").forEach(hold);

    scan(document);
    const mutations = new MutationObserver((records) => {
      for (const record of records) record.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node.classList.contains("hp-reveal") || node.matches("main section")) hold(node);
        scan(node);
      });
    });
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      mutations.disconnect();
      document.querySelectorAll("[data-pending]").forEach((el) => el.removeAttribute("data-pending"));
    };
  }, [routeKey]);
}
