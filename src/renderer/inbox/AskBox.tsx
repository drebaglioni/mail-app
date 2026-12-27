import {
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";

/** Commands and the AI take the place of the list, so the open email stays in view. */
export function AskBox({
  label,
  currentIndex,
  value,
  onChange,
  onKeyDown,
  onClose,
  children,
}: {
  label: string;
  /** Which of the choices the arrow keys have reached. */
  currentIndex: number;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLElement>(null);
  useEffect(() => {
    boxRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [currentIndex]);

  return (
    <div className="inbox-cover" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section
        ref={boxRef}
        className="inbox-list"
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <div className="inbox-tabs titlebar-drag">
          <textarea
            autoFocus
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={label}
            aria-label={label}
            spellCheck={false}
          />
          <button onClick={onClose} title="Close (Esc)">
            Close
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

/**
 * The arrow keys move through these while the cursor stays in the box, so it
 * isn't focus that shows the current one.
 */
export function Choice({
  isCurrent,
  label,
  shortcut,
  children,
  ...button
}: ComponentPropsWithoutRef<"button"> & {
  isCurrent: boolean;
  /** Names the group on its first row. */
  label?: string;
  /** Another way to do this, without opening the box. */
  shortcut?: string;
}) {
  return (
    <button className="inbox-row inbox-choice" aria-current={isCurrent} {...button}>
      <b aria-hidden="true">{label}</b>
      <span>{children}</span>
      {(shortcut || isCurrent) && <kbd>{shortcut || "↵"}</kbd>}
    </button>
  );
}
