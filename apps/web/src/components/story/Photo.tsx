import { useState } from "react";
import { Reveal } from "./motion";

/**
 * A photograph with a caption. The files live in /public/story. Until a file is added the slot shows a quiet tonal block with its caption,
 * so the layout is final and nothing breaks.
 */
export function Photo({ src, alt, caption, ratio = "4 / 5", delay = 0, className }: { src: string; alt: string; caption: string; ratio?: string; delay?: number; className?: string }) {
  const [missing, setMissing] = useState(false);
  return (
    <Reveal delay={delay} className={className}>
      <figure className="story-photo" data-missing={missing} style={{ "--ratio": ratio } as React.CSSProperties}>
        {!missing && <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setMissing(true)} />}
        <figcaption>{caption}</figcaption>
      </figure>
    </Reveal>
  );
}
