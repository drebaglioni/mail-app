import { useEffect, useRef } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { EmailDetail } from "../components/EmailDetail";
import { useInboxData } from "../hooks/useInboxData";
import { isPlainList, selectInbox, useAppStore } from "../store";
import { ClearScreen } from "./ClearScreen";
import { InboxList } from "./InboxList";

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
    (s) => selectInbox(s).activeTabId === INBOX_TAB_ID && !isPlainList(s.currentSplitId),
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
    if (selectedThreadId || composeState?.isOpen) return;
    useAppStore.setState({
      selectedThreadId: first.threadId,
      selectedEmailId: first.latestEmail.id,
    });
  }, [isInbox, accountId, splitId, first]);
}

export function Inbox({ isHidden }: { isHidden: boolean }) {
  useInboxData();
  useOpenFirst();
  const isReading = useAppStore((s) => s.selectedThreadId !== null || s.composeState?.isOpen);

  // Stays mounted while search results are up, so coming back is instant.
  return (
    <main className="inbox" style={{ display: isHidden ? "none" : undefined }}>
      <InboxList />
      {/* Search shows its own open email, and two editors would fight over one draft */}
      {!isHidden && (isReading ? <EmailDetail isFullView /> : <ClearScreen />)}
    </main>
  );
}
