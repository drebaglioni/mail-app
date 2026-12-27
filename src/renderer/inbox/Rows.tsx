import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useBodyPreload } from "../hooks/useBodyPreload";
import { useAppStore, type EmailThread } from "../store";

// Must match .inbox-row in inbox.css
const ROW = 32;
const SPARE_ROWS = 12;

/** The black list. Draws only the rows on screen, and follows the open email. */
export function Rows<T>({
  items,
  threadOf,
  heightOf = () => ROW,
  renderRow,
  label,
  testId,
  topKey,
  isHidden = false,
  children,
}: {
  items: T[];
  /** The conversation a row stands for, if it does. */
  threadOf: (item: T) => EmailThread | undefined;
  heightOf?: (item: T) => number;
  renderRow: (item: T) => ReactNode;
  label: string;
  testId: string;
  /** Goes back to the top whenever this changes. */
  topKey: string;
  isHidden?: boolean;
  /** Under the last row. */
  children?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => heightOf(items[index]),
    overscan: SPARE_ROWS,
  });
  // The virtualizer keeps old row heights, which are wrong once rows move
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [items, virtualizer]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [topKey]);

  // Only the open email is followed: following every change to the list would
  // fight the user's own scrolling.
  const latest = useRef({ items, threadOf });
  latest.current = { items, threadOf };
  useEffect(
    () =>
      useAppStore.subscribe(({ selectedThreadId }, before) => {
        if (!selectedThreadId || selectedThreadId === before.selectedThreadId) return;
        const { items, threadOf } = latest.current;
        const index = items.findIndex((item) => threadOf(item)?.threadId === selectedThreadId);
        if (index !== -1) virtualizer.scrollToIndex(index, { align: "auto" });
      }),
    [virtualizer],
  );

  const rows = virtualizer.getVirtualItems().filter(({ index }) => index < items.length);
  useBodyPreload(rows.flatMap(({ index }) => threadOf(items[index]) ?? []));

  return (
    <div
      ref={scrollRef}
      className="inbox-rows"
      data-testid={testId}
      role="region"
      aria-label={label}
      style={{ display: isHidden ? "none" : undefined }}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {rows.map(({ index, key, start, size }) => (
          <div
            key={key}
            className="inbox-item"
            style={{ height: size, transform: `translateY(${start}px)` }}
          >
            {renderRow(items[index])}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}
