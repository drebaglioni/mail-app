import { useState } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { isPlainList, selectInbox, useAppStore } from "../store";
import { openTab } from "./actions";
import { NewTabDialog } from "./NewTabDialog";

export function TabBar() {
  const inbox = useAppStore(selectInbox);
  const splitId = useAppStore((s) => s.currentSplitId);
  const snoozedCount = useAppStore((s) => s.snoozedThreadIds.size);
  const isSearching = useAppStore((s) => s.activeSearchQuery !== null);
  const [isAdding, setIsAdding] = useState(false);
  const activeId = splitId && isPlainList(splitId) ? splitId : inbox.activeTabId;

  const tab = (id: string, name: string, count: number) => (
    <button key={id} aria-current={id === activeId && !isSearching} onClick={() => openTab(id)}>
      {/* The bold copy holds the width, so opening a tab doesn't push the others along */}
      <b data-text={name}>{name}</b>
      {count > 0 && <span>{count}</span>}
    </button>
  );

  return (
    <nav className="inbox-tabs titlebar-no-drag" aria-label="Tabs">
      <div>
        {tab(INBOX_TAB_ID, "Inbox", inbox.needsYou.length)}
        {inbox.tabs.map(({ split, count }) => tab(split.id, split.name, count))}
        {splitId === "__sent__" && tab("__sent__", "Sent", 0)}
        {splitId === "__snoozed__" && tab("__snoozed__", "Snoozed", snoozedCount)}
      </div>
      <button onClick={() => setIsAdding(true)} aria-label="Make a new tab" title="Make a new tab">
        +
      </button>
      {isAdding && (
        <NewTabDialog
          existing={inbox.tabs.map(({ split }) => split)}
          onCreated={(id) => {
            setIsAdding(false);
            openTab(id);
          }}
          onClose={() => setIsAdding(false)}
        />
      )}
    </nav>
  );
}
