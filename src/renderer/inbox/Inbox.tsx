import { useEffect, useRef } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { EmailDetail } from "../components/EmailDetail";
import { useInboxData } from "../hooks/useInboxData";
import { isPlainList, selectInbox, useAppStore } from "../store";
import { showThread } from "./actions";
import { ClearScreen } from "./ClearScreen";
import { InboxList } from "./InboxList";
import { SearchList } from "./SearchList";
import { SelectionBar } from "./SelectionBar";

/**
 * Opens the first email that needs an answer whenever the inbox is entered.
 * Once per visit, so closing an email leaves it closed. It stays unread, since
 * the user hasn't chosen to look at it yet.
 */
function useOpenFirst(): void {
  const accountId = useAppStore((s) => s.currentAccountId);
  const splitId = useAppStore((s) => s.currentSplitId);
  const first = useAppStore((s) => selectInbox(s).needsYou[0]);
  const isInbox = useAppStore(
    (s) =>
      s.activeSearchQuery === null &&
      selectInbox(s).activeTabId === INBOX_TAB_ID &&
      !isPlainList(s.currentSplitId),
  );
  const openedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!isInbox) {
      openedFor.current = null;
      return;
    }
    const visit = `${accountId}|${splitId}`;
    if (!first || openedFor.current === visit) return;
    openedFor.current = visit;
    const { selectedThreadId, composeState } = useAppStore.getState();
    if (!selectedThreadId && !composeState?.isOpen) showThread(first);
  }, [isInbox, accountId, splitId, first]);
}

export function Inbox() {
  useInboxData();
  useOpenFirst();
  const isReading = useAppStore((s) => s.selectedThreadId !== null || s.composeState?.isOpen);
  const isSearching = useAppStore((s) => s.activeSearchQuery !== null);

  return (
    <main className="inbox">
      {/* Stays mounted during a search, so coming back is instant and keeps its place */}
      <InboxList isHidden={isSearching} />
      {isSearching && <SearchList />}
      {isReading ? (
        <EmailDetail isFullView />
      ) : isSearching ? (
        <section className="inbox-clear" />
      ) : (
        <ClearScreen />
      )}
      <SelectionBar />
    </main>
  );
}
