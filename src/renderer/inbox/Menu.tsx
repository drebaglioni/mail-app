import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { returnFocus } from "./text-cursor";

/** A short list of choices. Arrow keys move through it; Escape or clicking away closes it. */
export function MenuList({
  label,
  onClose,
  closeKey,
  children,
}: {
  label: string;
  onClose: () => void;
  /** The key that opened it, so pressing it again closes it. */
  closeKey?: string;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    if (!menu.contains(document.activeElement)) {
      menu.querySelector<HTMLElement>("input, button:not(:disabled)")?.focus();
    }
    return () => {
      // Back to the text or the button it was opened from. A row of the list would only
      // show that it has the focus, which nothing needs.
      const isWanted = opener?.closest(".inbox-page, .inbox-more");
      if (opener && isWanted && menu.contains(document.activeElement)) returnFocus(opener);
    };
  }, []);

  return (
    <div
      ref={menuRef}
      className="inbox-menu"
      role="menu"
      aria-label={label}
      onClick={onClose}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onClose();
      }}
      onKeyDown={(e) => {
        const field = e.target instanceof HTMLInputElement ? e.target : null;
        // In a date field the arrows change the date, so there they stay in it
        const isForField = field && (field.type !== "text" || e.key.length === 1);
        const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
        if (step && !isForField) {
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
          const current = items.findIndex((item) => item === document.activeElement);
          items[(current + step + items.length) % items.length]?.focus();
          e.preventDefault();
        } else if (e.key === "Escape" || (e.key === closeKey && !field)) {
          onClose();
        }
        // The app's own shortcuts would act on the email behind this menu
        e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

export function MenuItem({
  hint,
  onClick,
  isCurrent,
  isDisabled,
  isDanger,
  children,
}: {
  hint?: ReactNode;
  onClick: () => void;
  isCurrent?: boolean;
  isDisabled?: boolean;
  isDanger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      role="menuitem"
      aria-current={isCurrent}
      disabled={isDisabled}
      data-danger={isDanger}
      onClick={onClick}
    >
      <span>{children}</span>
      {hint && <kbd>{hint}</kbd>}
    </button>
  );
}

/** A word that opens a list of choices under it. */
export function WordMenu({
  word,
  label,
  isDisabled,
  children,
}: {
  word: ReactNode;
  label: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="inbox-more">
      <button
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        disabled={isDisabled}
        // Would close the open menu before the click does, or take the cursor out of a text
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setIsOpen(!isOpen)}
      >
        {word}
      </button>
      {isOpen && (
        <MenuList label={label} onClose={() => setIsOpen(false)}>
          {children}
        </MenuList>
      )}
    </div>
  );
}
