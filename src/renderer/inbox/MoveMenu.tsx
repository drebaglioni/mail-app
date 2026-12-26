import type { InboxSplit } from "../../shared/types";
import { selectInbox, useAppStore, type EmailThread } from "../store";
import { moveThread } from "./actions";

export function MoveMenu({ thread }: { thread: EmailThread }) {
  const tabs = useAppStore(selectInbox).tabs;
  const movedTo = useAppStore((s) => s.splitAssignments.get(thread.threadId));
  const close = () => useAppStore.getState().setShowMoveMenu(false);

  const move = (target: InboxSplit | "inbox") => {
    close();
    moveThread(thread, target);
  };

  return (
    <div
      className="inbox-menu"
      role="menu"
      aria-label="Move to"
      ref={(menu) => menu?.querySelector("button")?.focus()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
        if (step) {
          const items = [...e.currentTarget.querySelectorAll("button")];
          const current = items.findIndex((item) => item === document.activeElement);
          items[(current + step + items.length) % items.length]?.focus();
          e.preventDefault();
        } else if (e.key === "Escape" || e.key === "v") {
          close();
        }
        // The app's own shortcuts would act on the email behind this menu
        e.stopPropagation();
      }}
    >
      <button role="menuitem" onClick={() => move("inbox")}>
        Inbox
      </button>
      {tabs.map(({ split }) => (
        <button
          key={split.id}
          role="menuitem"
          disabled={movedTo === split.id}
          onClick={() => move(split)}
        >
          {split.name}
          {movedTo === split.id && <span>Here now</span>}
        </button>
      ))}
    </div>
  );
}
