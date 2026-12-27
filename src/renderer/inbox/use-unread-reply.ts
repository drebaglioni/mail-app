import { useEffect, useRef, useState, type RefObject } from "react";

// While an email's own text is still loading, the reply can flash by on screen
const SETTLE_MS = 400;
// Keeps a line or two of what was on screen when moving down a screenful
const OVERLAP = 60;

function pageAround(element: Element | null) {
  const page = element?.closest(".inbox-read");
  // The pinned row of buttons covers the bottom of the page
  const covered = page?.querySelector<HTMLElement>(".inbox-send")?.offsetHeight ?? 0;
  return page ? { page, covered } : null;
}

/**
 * A drafted reply can start below a long email. Until its end has been on
 * screen, or it has been clicked into, sending it would send words the user
 * hasn't seen.
 */
export function useUnreadReply(isEnabled: boolean): {
  /** Goes on an empty element right after the reply. */
  endRef: RefObject<HTMLDivElement>;
  isUnread: boolean;
  markRead: () => void;
  /** Brings the next unseen part on screen. */
  showNextPart: () => void;
} {
  const endRef = useRef<HTMLDivElement>(null);
  const [isBelow, setIsBelow] = useState(false);
  const [isRead, setIsRead] = useState(!isEnabled);

  useEffect(() => {
    const end = endRef.current;
    const around = pageAround(end);
    if (isRead || !end || !around) return;
    let settled: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(settled);
        setIsBelow(!entry.isIntersecting);
        if (entry.isIntersecting) settled = setTimeout(() => setIsRead(true), SETTLE_MS);
      },
      { root: around.page, rootMargin: `0px 0px -${around.covered}px` },
    );
    observer.observe(end);
    return () => {
      clearTimeout(settled);
      observer.disconnect();
    };
  }, [isRead]);

  const showNextPart = () => {
    const reply = endRef.current?.parentElement;
    const around = pageAround(endRef.current);
    if (!reply || !around) return;
    const { page, covered } = around;
    const top = reply.getBoundingClientRect().top - page.getBoundingClientRect().top;
    const screenful = page.clientHeight - covered - OVERLAP;
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    page.scrollBy({
      top: top > OVERLAP ? top : screenful,
      behavior: isStill ? "instant" : "smooth",
    });
  };

  return { endRef, isUnread: isBelow && !isRead, markRead: () => setIsRead(true), showNextPart };
}
