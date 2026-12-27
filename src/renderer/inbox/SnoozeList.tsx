import { useState } from "react";
import { formatSnoozeTime, getSnoozeOptions, parseSnoozeText } from "../components/SnoozeMenu";
import { useAppStore } from "../store";
import { MenuItem, MenuList } from "./Menu";
import { TimeChoices } from "./TimeChoices";

/** The list opens under this, wherever on screen it is. */
export function SnoozeButton() {
  const isOpen = useAppStore((s) => s.showSnoozeMenu);
  return (
    <button
      className="inbox-snooze-word"
      // Keeps the open menu's blur from closing it before this click toggles it
      onMouseDown={(e) => isOpen && e.preventDefault()}
      onClick={() => useAppStore.getState().setShowSnoozeMenu(!isOpen)}
      aria-haspopup="menu"
      aria-expanded={isOpen}
    >
      Snooze <kbd>H</kbd>
    </button>
  );
}

/** When an email should come back: type it, or pick one. */
export function SnoozeList({
  onSnooze,
  onClose,
}: {
  onSnooze: (until: number) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const until = typed.trim() ? parseSnoozeText(typed) : null;
  const canSnooze = until !== null && until > Date.now();

  return (
    <MenuList label="Snooze" closeKey="h" onClose={onClose}>
      <input
        autoFocus
        aria-label="When should it come back?"
        placeholder="2 hours, friday, tomorrow 3pm"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !canSnooze) return;
          onSnooze(until);
          onClose();
        }}
      />
      {typed.trim() === "" ? (
        <TimeChoices
          verb="Bring it back"
          times={getSnoozeOptions().map(({ label, sublabel, getTime }) => ({
            label: label.charAt(0) + label.slice(1).toLowerCase(),
            when: sublabel,
            at: getTime(),
          }))}
          onChoose={onSnooze}
        />
      ) : canSnooze ? (
        <MenuItem hint="↵" onClick={() => onSnooze(until)}>
          {formatSnoozeTime(until)}
        </MenuItem>
      ) : (
        <p>Exo can’t read that as a time yet</p>
      )}
    </MenuList>
  );
}
