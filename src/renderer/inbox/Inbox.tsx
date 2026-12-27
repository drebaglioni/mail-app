import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import { useInboxData } from "../hooks/useInboxData";
import { captureException } from "../services/posthog";
import {
  isPlainList,
  selectInbox,
  selectSplitFilteredThreads,
  useAppStore,
  type EmailThread,
} from "../store";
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

type State = ReturnType<typeof useAppStore.getState>;

/** The first email of the list. In the inbox, only one that needs an answer. */
function selectFirst(state: State): EmailThread | undefined {
  if (isPlainList(state.currentSplitId)) return selectSplitFilteredThreads(state).threads[0];
  const { activeTabId, needsYou, visible } = selectInbox(state);
  return activeTabId === INBOX_TAB_ID ? needsYou[0] : visible[0];
}

/**
 * Opens the first email whenever a list is entered. Once per visit, so closing
 * an email leaves it closed. It stays unread, since the user hasn't chosen to
 * look at it yet.
 */
function useOpenFirst(): void {
  const first = useAppStore(selectFirst);
  const visit = useAppStore((s) =>
    s.activeSearchQuery === null ? `${s.currentAccountId}|${s.currentSplitId}` : null,
  );
  const hasOpened = useRef(false);

  useEffect(() => {
    hasOpened.current = false;
  }, [visit]);
  useEffect(() => {
    if (!first || visit === null || hasOpened.current) return;
    hasOpened.current = true;
    const { selectedThreadId, composeState } = useAppStore.getState();
    if (!selectedThreadId && !composeState?.isOpen) showThread(first);
  }, [visit, first]);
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
