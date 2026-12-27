import { useEffect, useRef, useState, type ReactNode } from "react";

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

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu || menu.contains(document.activeElement)) return;
    menu.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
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
        // Keeps the open menu's blur from closing it before this click toggles it
        onMouseDown={(e) => isOpen && e.preventDefault()}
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
