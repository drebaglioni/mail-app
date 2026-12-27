import type { InboxSplit } from "../../shared/types";
import { selectInbox, useAppStore, type EmailThread } from "../store";
import { moveThread } from "./actions";
import { MenuItem, MenuList } from "./Menu";

export function MoveMenu({ thread }: { thread: EmailThread }) {
  const tabs = useAppStore(selectInbox).tabs;
  const movedTo = useAppStore((s) => s.splitAssignments.get(thread.threadId));
  const move = (target: InboxSplit | "inbox") => moveThread(thread, target);

  return (
    <MenuList
      label="Move to"
      closeKey="v"
      onClose={() => useAppStore.getState().setShowMoveMenu(false)}
    >
      <MenuItem onClick={() => move("inbox")}>Inbox</MenuItem>
      {tabs.map(({ split }) => {
        const isHere = movedTo === split.id;
        return (
          <MenuItem
            key={split.id}
            hint={isHere && "Here now"}
            isDisabled={isHere}
            onClick={() => move(split)}
          >
            {split.name}
          </MenuItem>
        );
      })}
    </MenuList>
  );
}
