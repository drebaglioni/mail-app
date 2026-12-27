import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { useInboxData } from "../hooks/useInboxData";
import { captureException } from "../services/posthog";
import { isPlainList, selectInbox, useAppStore } from "../store";
import { showThread } from "./actions";
import { InboxList } from "./InboxList";
import { ListFoot } from "./ListFoot";
import { NewEmail } from "./NewEmail";
import { NewTab } from "./NewTab";
import { NothingOpen } from "./NothingOpen";
import { closePage, usePage } from "./page";
import { Reader } from "./Reader";
import { SearchField } from "./SearchField";
import { SearchList } from "./SearchList";
import { Selected } from "./Selected";
import { Shortcuts } from "./Shortcuts";
import { StatusLines } from "./StatusLines";
import { TabBar } from "./TabBar";
import { useInboxKeys } from "./use-inbox-keys";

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

/** One email that can't be drawn shouldn't take the whole inbox down with it. */
class PageGuard extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  componentDidCatch(error: Error, { componentStack }: ErrorInfo) {
    captureException(error, { component: "Inbox", componentStack });
  }

  render() {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <section className="inbox-page">
        <h1>Couldn’t show this email</h1>
        <footer className="inbox-dock">
          <button className="inbox-primary" onClick={() => this.setState({ hasFailed: false })}>
            Retry
          </button>
        </footer>
      </section>
    );
  }
}

function Page() {
  const threadId = useAppStore((s) => s.selectedThreadId);
  const isSelecting = useAppStore((s) => s.selectedThreadIds.size > 0);
  const compose = useAppStore((s) => s.composeState);
  const newEmailAccountId = useAppStore((s) => {
    const draftId = s.composeState?.restoredDraft?.localDraftId;
    const draft = draftId ? s.localDrafts.find(({ id }) => id === draftId) : undefined;
    const usual = s.accounts.find((account) => account.isPrimary) ?? s.accounts[0];
    return draft?.accountId ?? s.currentAccountId ?? usual?.id;
  });

  if (compose?.isOpen && compose.mode === "new" && newEmailAccountId) {
    const { restoredDraft } = compose;
    return (
      <NewEmail
        key={restoredDraft?.localDraftId}
        accountId={newEmailAccountId}
        restored={restoredDraft}
      />
    );
  }
  if (isSelecting) return <Selected />;
  if (threadId) {
    return (
      <PageGuard key={threadId}>
        <Reader />
      </PageGuard>
    );
  }
  return <NothingOpen />;
}

/** The new look: a black list, and a page for whatever is open. */
export function Inbox({
  isChecking,
  hasCheckFailed,
  onCheckMail,
  onSwitchAccount,
  messages,
}: {
  isChecking: boolean;
  hasCheckFailed: boolean;
  onCheckMail: () => void;
  onSwitchAccount: (accountId: string | null) => void;
  /** What the app has to say, such as that something was archived. */
  messages: ReactNode;
}) {
  const page = usePage((s) => s.page);
  useInboxData();
  useOpenFirst();
  useInboxKeys();

  // Choosing an email or starting one takes the place of what covers the page
  useEffect(
    () =>
      useAppStore.subscribe((state, before) => {
        const hasMovedOn =
          state.selectedThreadId !== before.selectedThreadId ||
          state.composeState !== before.composeState ||
          state.selectedThreadIds !== before.selectedThreadIds;
        if (hasMovedOn) closePage();
      }),
    [],
  );

  const isSearching = useAppStore((s) => s.isSearchOpen || s.activeSearchQuery !== null);

  return (
    <main className="inbox">
      <h1 className="sr-only">Exo</h1>
      <section className="inbox-list" aria-label="Mail">
        {isSearching ? <SearchField /> : <TabBar />}
        {/* Stays mounted during a search, so coming back is instant and keeps its place */}
        <InboxList isHidden={isSearching} />
        {isSearching && <SearchList />}
        <div className="inbox-messages">
          <StatusLines hasCheckFailed={hasCheckFailed} onCheckMail={onCheckMail} />
          {messages}
        </div>
        <ListFoot
          isChecking={isChecking}
          onCheckMail={onCheckMail}
          onSwitchAccount={onSwitchAccount}
        />
      </section>
      {page === "new-tab" && <NewTab onClose={closePage} />}
      {page === "shortcuts" && <Shortcuts onClose={closePage} />}
      {page === null && <Page />}
    </main>
  );
}
