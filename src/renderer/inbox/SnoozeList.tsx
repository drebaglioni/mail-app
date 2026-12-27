import { useAppStore } from "../store";
import { MenuList } from "./Menu";
import { TimeMenu } from "./TimeMenu";

/** The list opens above this, wherever on screen it is. */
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
      title="Snooze (H)"
    >
      Snooze
    </button>
  );
}

/** When an email should come back. */
export function SnoozeList({
  onSnooze,
  onClose,
}: {
  onSnooze: (until: number) => void;
  onClose: () => void;
}) {
  return (
    <MenuList label="Snooze" closeKey="h" onClose={onClose}>
      <TimeMenu onChoose={onSnooze} />
    </MenuList>
  );
}
