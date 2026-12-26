import { useState } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { INBOX_TAB_ID } from "../../shared/types";
import { isPlainList, useAppStore } from "../store";
import { openTab } from "./actions";
import type { InboxModel } from "./inbox-model";
import { NewTabDialog } from "./NewTabDialog";

export function TabBar({ inbox }: { inbox: InboxModel }) {
  const splitId = useAppStore((s) => s.currentSplitId);
  const snoozedCount = useAppStore((s) => s.snoozedThreadIds.size);
  const [isAdding, setIsAdding] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const activeId = splitId && isPlainList(splitId) ? splitId : inbox.activeTabId;

  const tab = (id: string, name: string, count?: number) => (
    <button key={id} aria-current={id === activeId} onClick={() => openTab(id)}>
      {name}
      {count ? <span> {count}</span> : null}
    </button>
  );

  return (
    <nav className="inbox-tabs" aria-label="Tabs">
      <div className="inbox-tabs-scroll">
        {tab(INBOX_TAB_ID, "Inbox", inbox.needsYou.length)}
        {inbox.tabs.map(({ split, count }) => tab(split.id, split.name, count))}
        {splitId === "__sent__" && tab("__sent__", "Sent")}
        {splitId === "__snoozed__" && tab("__snoozed__", "Snoozed", snoozedCount)}
        <button
          onClick={() => setIsAdding(true)}
          aria-label="Make a new tab"
          title="Make a new tab"
        >
          <Plus size={17} />
        </button>
      </div>
      <div className="inbox-more" onMouseLeave={() => setIsMoreOpen(false)}>
        <button
          onClick={() => setIsMoreOpen(!isMoreOpen)}
          aria-label="Sent and snoozed"
          aria-expanded={isMoreOpen}
          title="Sent and snoozed"
        >
          <MoreHorizontal size={18} />
        </button>
        {isMoreOpen && (
          <div className="inbox-menu" onClick={() => setIsMoreOpen(false)}>
            <button onClick={() => openTab("__sent__")}>Sent</button>
            <button onClick={() => openTab("__snoozed__")}>
              Snoozed {snoozedCount > 0 && <span>{snoozedCount}</span>}
            </button>
          </div>
        )}
      </div>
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
