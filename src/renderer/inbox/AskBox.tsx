import {
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

/** The box for search, commands and the AI: a line to type in, and what fits it below. */
export function AskBox({
  label,
  placeholder,
  currentIndex,
  inputRef,
  value,
  onChange,
  onKeyDown,
  onClose,
  children,
}: {
  label: string;
  placeholder: string;
  /** Which of the choices the arrow keys have reached. */
  currentIndex: number;
  inputRef: RefObject<HTMLInputElement>;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [currentIndex]);

  return (
    <div className="inbox-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={boxRef}
        className="inbox-box inbox-picker"
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <input
          ref={inputRef}
          autoFocus
          className="inbox-box-title"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={label}
        />
        {children}
      </div>
    </div>
  );
}

/**
 * The arrow keys move through these while the cursor stays in the box, so it
 * isn't focus that shows the current one.
 */
export function Choice({
  isCurrent,
  shortcut,
  children,
  ...button
}: ComponentPropsWithoutRef<"button"> & {
  isCurrent: boolean;
  /** Another way to do this, without opening the box. */
  shortcut?: string;
}) {
  return (
    <button className="inbox-choice" aria-current={isCurrent} {...button}>
      <span>{children}</span>
      {(shortcut || isCurrent) && <kbd>{shortcut || "↵"}</kbd>}
    </button>
  );
}
