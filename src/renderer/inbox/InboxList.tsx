import { useDeferredValue, useMemo, type MouseEvent } from "react";
import { INBOX_TAB_ID, type LocalDraft } from "../../shared/types";
import {
  isPlainList,
  selectInbox,
  selectSplitFilteredThreads,
  useAppStore,
  type EmailThread,
} from "../store";
import { archiveThreads } from "../hooks/useBatchActions";
import { useBodyPreload } from "../hooks/useBodyPreload";
import { getSenderIdentity } from "../services/email-capsule";
import { openLocalDraft } from "../utils/open-local-draft";
import { openThread, toggleGroup } from "./actions";
import type { InboxModel, MailGroup } from "./inbox-model";
import type { KeyLabel } from "./key-email";
import { Rows } from "./Rows";
import { ThreadRow } from "./ThreadRow";

type Item =
  | {
      kind: "thread";
      thread: EmailThread;
      needsYou?: boolean;
      isQuiet?: boolean;
      label?: KeyLabel;
    }
  | { kind: "draft"; draft: LocalDraft }
  | { kind: "gap" }
  | { kind: "group"; group: MailGroup; isOpen: boolean };

// Must match .inbox-row in inbox.css
const ROW = 32;
const GAP = 20;
const heightOf = ({ kind }: Item) => (kind === "gap" ? GAP : ROW);
const threadOf = (item: Item) => (item.kind === "thread" ? item.thread : undefined);

const PRELOAD_NEIGHBORS = 10;

function inboxItems(inbox: InboxModel, drafts: LocalDraft[], openGroup: string | null): Item[] {
  const quiet = (threads: EmailThread[]) =>
    threads.map((thread): Item => ({ kind: "thread", thread, isQuiet: true }));

  const needsYou = inbox.needsYou.map(
    (thread): Item => ({
      kind: "thread",
      thread,
      needsYou: true,
      label: inbox.keyEmails.get(thread.threadId),
    }),
  );
  const others = [
    ...drafts.map((draft): Item => ({ kind: "draft", draft })),
    ...quiet(inbox.others),
    ...inbox.groups.flatMap((group): Item[] => {
      const isOpen = group.id === openGroup;
      return [{ kind: "group", group, isOpen }, ...(isOpen ? quiet(group.threads) : [])];
    }),
  ];
  return needsYou.length > 0 && others.length > 0
    ? [...needsYou, { kind: "gap" }, ...others]
    : [...needsYou, ...others];
}

function GroupRow({ group, isOpen }: { group: MailGroup; isOpen: boolean }) {
  // Named, so someone filed here by mistake can be spotted without opening it
  const names = [
    ...new Set(group.threads.map((t) => getSenderIdentity({ from: t.displaySender }).name)),
  ];
  return (
    <div className="inbox-group" data-open={isOpen}>
      <button className="inbox-row" onClick={() => toggleGroup(group)} aria-expanded={isOpen}>
        <b>{group.label}</b>
        <span>{names.join(", ")}</span>
        <time>{group.threads.length}</time>
      </button>
      <button
        onClick={() => archiveThreads(group.threads)}
        aria-label={`Archive all in ${group.label}`}
      >
        Archive all
      </button>
    </div>
  );
}

function DraftRow({ draft }: { draft: LocalDraft }) {
  return (
    <button className="inbox-row" data-quiet="true" onClick={() => openLocalDraft(draft)}>
      <b>{draft.to[0] ? getSenderIdentity({ from: draft.to[0] }).name : "No recipient"}</b>
      <span>{draft.subject || draft.bodyText || "No subject"}</span>
      <time>Draft</time>
    </button>
  );
}

function handleRowClick(thread: EmailThread, event: MouseEvent): void {
  const state = useAppStore.getState();

  if (event.shiftKey) {
    const anchor = state.lastSelectedThreadId ?? state.selectedThreadId;
    const ids = selectSplitFilteredThreads(state).threads.map((t) => t.threadId);
    const [from, to] = [ids.indexOf(anchor ?? thread.threadId), ids.indexOf(thread.threadId)].sort(
      (a, b) => a - b,
    );
    state.setThreadsSelected([
      ...new Set([...state.selectedThreadIds, ...ids.slice(Math.max(from, 0), to + 1)]),
    ]);
    state.setLastSelectedThreadId(thread.threadId);
    return;
  }
  if (event.metaKey || event.ctrlKey) {
    state.toggleThreadSelected(thread.threadId);
    return;
  }
  if (state.selectedThreadIds.size > 0) state.clearSelectedThreads();
  openThread(thread);
}

/** Loads the emails around the open one. On its own, so J and K don't redraw the list. */
function NeighborPreload() {
  const { threads } = useAppStore(selectSplitFilteredThreads);
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const index = threads.findIndex((thread) => thread.threadId === selectedThreadId);
  useBodyPreload(
    index === -1
      ? []
      : threads.slice(Math.max(0, index - PRELOAD_NEIGHBORS), index + PRELOAD_NEIGHBORS + 1),
  );
  return null;
}

function renderRow(item: Item) {
  switch (item.kind) {
    case "gap":
      return null;
    case "group":
      return <GroupRow group={item.group} isOpen={item.isOpen} />;
    case "draft":
      return <DraftRow draft={item.draft} />;
    case "thread":
      return (
        <ThreadRow
          thread={item.thread}
          needsYou={item.needsYou}
          isQuiet={item.isQuiet}
          label={item.label}
          onClick={handleRowClick}
        />
      );
  }
}

export function InboxList({ isHidden }: { isHidden: boolean }) {
  const inbox = useAppStore(selectInbox);
  const { threads: listed } = useAppStore(selectSplitFilteredThreads);
  const splitId = useAppStore((s) => s.currentSplitId);
  const openGroup = useAppStore((s) => s.openMailGroup);
  const accountId = useAppStore((s) => s.currentAccountId);
  const localDrafts = useAppStore((s) => s.localDrafts);
  const showsInbox = inbox.activeTabId === INBOX_TAB_ID && !isPlainList(splitId);

  const latest = useMemo(
    () =>
      showsInbox
        ? inboxItems(
            inbox,
            localDrafts.filter((draft) => !accountId || draft.accountId === accountId),
            openGroup,
          )
        : listed.map((thread): Item => ({ kind: "thread", thread })),
    [showsInbox, inbox, localDrafts, accountId, openGroup, listed],
  );
  // Drawn after the email that was opened, unless nothing is on screen yet
  const deferred = useDeferredValue(latest);
  const items = deferred.length > 0 ? deferred : latest;

  return (
    <Rows
      items={items}
      threadOf={threadOf}
      heightOf={heightOf}
      renderRow={renderRow}
      label="Emails"
      testId="inbox-rows"
      topKey={`${splitId}|${accountId}`}
      isHidden={isHidden}
    >
      <NeighborPreload />
      {items.length === 0 && !showsInbox && <p className="inbox-none">Empty</p>}
    </Rows>
  );
}
