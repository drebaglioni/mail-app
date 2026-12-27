import { useEffect, useRef, useState, type RefObject } from "react";

// While an email is still being drawn, the end of the reply can flash by
const SETTLE_MS = 300;
// Keeps a line or two of what was on screen when moving down a screenful
const OVERLAP = 48;

/**
 * Whether the end of a drafted reply has been on screen. Until then, sending it
 * would send words the user hasn't seen.
 */
export function useSeenAll(
  pageRef: RefObject<HTMLElement>,
  isEnabled: boolean,
): {
  /** Goes on an empty element right after the reply. */
  endRef: RefObject<HTMLDivElement>;
  hasSeenAll: boolean;
  /** Brings the next part on screen. */
  showMore: () => void;
} {
  const endRef = useRef<HTMLDivElement>(null);
  const [isBelow, setIsBelow] = useState(false);
  const [isSeen, setIsSeen] = useState(!isEnabled);

  useEffect(() => {
    if (isSeen || !endRef.current) return;
    let settled: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(settled);
        setIsBelow(!entry.isIntersecting);
        if (entry.isIntersecting) settled = setTimeout(() => setIsSeen(true), SETTLE_MS);
      },
      { root: pageRef.current },
    );
    observer.observe(endRef.current);
    return () => {
      clearTimeout(settled);
      observer.disconnect();
    };
  }, [isSeen, pageRef]);

  const showMore = () => {
    const page = pageRef.current;
    if (!page) return;
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    page.scrollBy({
      top: page.clientHeight - OVERLAP,
      behavior: isStill ? "instant" : "smooth",
    });
  };

  return { endRef, hasSeenAll: isSeen || !isBelow, showMore };
}
