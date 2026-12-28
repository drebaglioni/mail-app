import { useEffect, useRef } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { isPlainList, selectInbox, selectThreadedEmails, useAppStore } from "../store";
import { openTab } from "./actions";
import { openPage } from "./page";

/** The top of the list, which is also where the window is dragged by. */
export function TabBar() {
  const inbox = useAppStore(selectInbox);
  const splitId = useAppStore((s) => s.currentSplitId);
  const { snoozedCount } = useAppStore(selectThreadedEmails);
  const activeId = splitId && isPlainList(splitId) ? splitId : inbox.activeTabId;

  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  const tab = (id: string, name: string, count: number) => (
    <button key={id} aria-current={id === activeId} onClick={() => openTab(id)}>
      <b>{name}</b>
      {count > 0 && <span> {count}</span>}
    </button>
  );

  return (
    <nav className="inbox-tabs titlebar-drag" aria-label="Tabs">
      <div ref={tabsRef}>
        {tab(INBOX_TAB_ID, "Inbox", inbox.needsYou.length)}
        {inbox.tabs.map(({ split, count }) => tab(split.id, split.name, count))}
        {splitId === "__sent__" && tab("__sent__", "Sent", 0)}
        {splitId === "__snoozed__" && tab("__snoozed__", "Snoozed", snoozedCount)}
      </div>
      <button onClick={() => openPage("new-tab")} aria-label="New tab" title="New tab">
        +
      </button>
    </nav>
  );
}
