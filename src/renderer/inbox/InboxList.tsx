import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  HEURISTIC_ANALYSIS_REASON,
  INBOX_TAB_ID,
  type InboxSplit,
  type LocalDraft,
} from "../../shared/types";
import {
  isPlainList,
  selectInbox,
  selectSplitFilteredThreads,
  useAppStore,
  type EmailThread,
} from "../store";
import { BatchActionBar } from "../components/BatchActionBar";
import {
  archiveThreads,
  batchArchive,
  batchMarkUnread,
  batchToggleStar,
  batchTrash,
} from "../hooks/useBatchActions";
import { useBodyPreload } from "../hooks/useBodyPreload";
import { getSenderIdentity } from "../services/email-capsule";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { openLocalDraft } from "../utils/open-local-draft";
import { openThread, removeTab, toggleGroup } from "./actions";
import type { InboxModel, MailGroup } from "./inbox-model";
import type { KeyLabel } from "./key-email";
import { Seal, shortDate } from "./sender";
import { TabBar } from "./TabBar";

type Item =
  | { kind: "heading"; text: string }
  | { kind: "person"; thread: EmailThread; label: KeyLabel | undefined }
  | { kind: "small"; thread: EmailThread }
  | { kind: "draft"; draft: LocalDraft }
  | { kind: "group"; group: MailGroup; isOpen: boolean };

// Must match the heights in inbox.css
const HEIGHT: Record<Item["kind"], number> = {
  heading: 40,
  person: 64,
  small: 46,
  draft: 46,
  group: 46,
};
const PRELOAD_NEIGHBORS = 10;

const NUMBERS = [
  "Nobody",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
];

function countPeople(threads: EmailThread[]): number {
  return new Set(threads.map((thread) => getSenderIdentity({ from: thread.displaySender }).email))
    .size;
}

export function peopleHeading(needsYou: EmailThread[]): string {
  const count = countPeople(needsYou);
  if (count === 0) return "All clear";
  return `${NUMBERS[count] ?? count} ${count === 1 ? "person needs" : "people need"} you`;
}

/** What the sender wants, or how the email starts if Exo hasn't worked it out. */
function wants(thread: EmailThread): string {
  const reason = thread.analysis?.reason;
  if (reason && reason !== HEURISTIC_ANALYSIS_REASON) return reason;
  return decodeHtmlEntities(thread.latestReceivedEmail.snippet ?? thread.subject);
}

function inboxItems(inbox: InboxModel, drafts: LocalDraft[], openGroup: string | null): Item[] {
  const section = (text: string, items: Item[]): Item[] =>
    items.length > 0 ? [{ kind: "heading", text }, ...items] : [];
  const small = (threads: EmailThread[]) =>
    threads.map((thread): Item => ({ kind: "small", thread }));

  return [
    ...inbox.needsYou.map(
      (thread): Item => ({
        kind: "person",
        thread,
        label: inbox.keyEmails.get(thread.threadId),
      }),
    ),
    ...section("Not sorted yet", small(inbox.unsorted)),
    ...section("Good to know, no reply needed", small(inbox.goodToKnow)),
    ...section(
      "Drafts you started",
      drafts.map((draft): Item => ({ kind: "draft", draft })),
    ),
    ...section(
      "Everything else",
      inbox.groups.flatMap((group): Item[] => {
        const isOpen = group.id === openGroup;
        return [{ kind: "group", group, isOpen }, ...(isOpen ? small(group.threads) : [])];
      }),
    ),
  ];
}

const ThreadRow = memo(function ThreadRow({
  thread,
  tall,
  label,
  isCurrent,
  isChecked,
  onClick,
}: {
  thread: EmailThread;
  tall: boolean;
  label?: KeyLabel;
  isCurrent: boolean;
  isChecked: boolean;
  onClick: (thread: EmailThread, event: React.MouseEvent) => void;
}) {
  const { name } = getSenderIdentity({ from: thread.displaySender });
  return (
    <button
      className={tall ? "inbox-row" : "inbox-row inbox-row-small"}
      data-thread-id={thread.threadId}
      data-tone={label?.tone}
      data-checked={isChecked || undefined}
      data-unread={thread.isUnread || undefined}
      aria-current={isCurrent}
      onClick={(event) => onClick(thread, event)}
    >
      <Seal from={thread.displaySender} />
      <b>{name}</b>
      <span className="inbox-row-why">
        {tall ? wants(thread) : decodeHtmlEntities(thread.subject)}
      </span>
      {label ? <strong>{label.text}</strong> : <time>{shortDate(thread.latestReceivedDate)}</time>}
    </button>
  );
});

function GroupRow({ group, isOpen }: { group: MailGroup; isOpen: boolean }) {
  const senders = [
    ...new Set(group.threads.map((t) => getSenderIdentity({ from: t.displaySender }).name)),
  ];
  return (
    <div className="inbox-group" data-group={group.id}>
      <button onClick={() => toggleGroup(group)} aria-expanded={isOpen}>
        <span className="inbox-group-count">{group.threads.length}</span>
        <b>{group.label}</b>
        <span className="inbox-row-why">{senders.slice(0, 5).join(", ")}</span>
      </button>
      <button
        className="inbox-group-clear"
        onClick={() => archiveThreads(group.threads)}
        aria-label={`Archive all in ${group.label}`}
      >
        Clear
      </button>
    </div>
  );
}

function DraftRow({ draft }: { draft: LocalDraft }) {
  return (
    <button className="inbox-row inbox-row-small" onClick={() => openLocalDraft(draft)}>
      <Seal from={draft.to[0] ?? "?"} />
      <b>{draft.to[0] ? getSenderIdentity({ from: draft.to[0] }).name : "No one yet"}</b>
      <span className="inbox-row-why">{draft.subject || "No subject"}</span>
      <time>{shortDate(draft.updatedAt)}</time>
    </button>
  );
}

function ListHeading({ inbox, tab }: { inbox: InboxModel; tab: InboxSplit | undefined }) {
  const splitId = useAppStore((s) => s.currentSplitId);
  const hasEmails = useAppStore((s) => s.emails.length > 0);
  if (tab) {
    return (
      <div className="inbox-say">
        <h2>{tab.name}</h2>
        <button className="inbox-quiet" onClick={() => void removeTab(tab)}>
          Remove this tab
        </button>
      </div>
    );
  }
  const text = isPlainList(splitId)
    ? splitId === "__sent__"
      ? "Sent"
      : "Snoozed"
    : hasEmails
      ? peopleHeading(inbox.needsYou)
      : "Getting your mail";
  return (
    <div className="inbox-say">
      <h2 aria-live="polite">{text}</h2>
    </div>
  );
}

function handleRowClick(thread: EmailThread, event: React.MouseEvent): void {
  const state = useAppStore.getState();
  const onSeal = event.target instanceof Element && event.target.closest(".inbox-seal") !== null;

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
  if (event.metaKey || event.ctrlKey || onSeal) {
    state.toggleThreadSelected(thread.threadId);
    return;
  }
  if (state.selectedThreadIds.size > 0) state.clearSelectedThreads();
  openThread(thread);
}

export function InboxList() {
  const inbox = useAppStore(selectInbox);
  const { threads: listed } = useAppStore(selectSplitFilteredThreads);
  const splitId = useAppStore((s) => s.currentSplitId);
  const openGroup = useAppStore((s) => s.openMailGroup);
  const accountId = useAppStore((s) => s.currentAccountId);
  const localDrafts = useAppStore((s) => s.localDrafts);
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const checkedIds = useAppStore((s) => s.selectedThreadIds);
  const tab = inbox.tabs.find(({ split }) => split.id === inbox.activeTabId)?.split;
  const showsInbox = inbox.activeTabId === INBOX_TAB_ID && !isPlainList(splitId);

  const items = useDeferredValue(
    useMemo(
      () =>
        showsInbox
          ? inboxItems(
              inbox,
              localDrafts.filter((draft) => !accountId || draft.accountId === accountId),
              openGroup,
            )
          : listed.map((thread): Item => ({ kind: "small", thread })),
      [showsInbox, inbox, localDrafts, accountId, openGroup, listed],
    ),
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => HEIGHT[items[index].kind],
    overscan: 12,
  });
  // The virtualizer keeps old row heights, which are wrong once rows move
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [items, virtualizer]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [splitId, accountId]);

  useEffect(() => {
    if (!selectedThreadId) return;
    const index = items.findIndex(
      (item) => "thread" in item && item.thread.threadId === selectedThreadId,
    );
    if (index !== -1) virtualizer.scrollToIndex(index, { align: "auto" });
    // Only when the selection moves; following every list change would fight
    // the user's own scrolling.
  }, [selectedThreadId]);

  const rows = virtualizer.getVirtualItems();
  const selectedIndex = listed.findIndex((thread) => thread.threadId === selectedThreadId);
  useBodyPreload([
    ...new Set([
      ...rows.flatMap(({ index }) => {
        const item = items[index];
        return item && "thread" in item ? [item.thread] : [];
      }),
      ...(selectedIndex === -1
        ? []
        : listed.slice(
            Math.max(0, selectedIndex - PRELOAD_NEIGHBORS),
            selectedIndex + PRELOAD_NEIGHBORS + 1,
          )),
    ]),
  ]);

  const { selectAllThreads, clearSelectedThreads, setShowSnoozeMenu } = useAppStore.getState();

  return (
    <section className="inbox-list" aria-label="Email">
      <TabBar inbox={inbox} />
      <ListHeading inbox={inbox} tab={tab} />
      <BatchActionBar
        selectedCount={checkedIds.size}
        totalCount={listed.length}
        onArchive={batchArchive}
        onTrash={batchTrash}
        onMarkUnread={batchMarkUnread}
        onToggleStar={batchToggleStar}
        onSnooze={() => setShowSnoozeMenu(true)}
        onSelectAll={() => selectAllThreads(listed.map((thread) => thread.threadId))}
        onClearSelection={clearSelectedThreads}
      />
      <div ref={scrollRef} className="inbox-scroll" data-testid="inbox-rows">
        {items.length === 0 && tab && (
          <p className="inbox-none">Nothing here yet. New mail that fits will land here.</p>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {rows.map(({ index, key, start, size }) => {
            const item = items[index];
            if (!item) return null;
            const isCurrent = "thread" in item && item.thread.threadId === selectedThreadId;
            return (
              <div
                key={key}
                className="inbox-item"
                data-current={isCurrent || undefined}
                style={{ height: size, transform: `translateY(${start}px)` }}
              >
                {item.kind === "heading" && <h3>{item.text}</h3>}
                {item.kind === "group" && <GroupRow group={item.group} isOpen={item.isOpen} />}
                {item.kind === "draft" && <DraftRow draft={item.draft} />}
                {(item.kind === "person" || item.kind === "small") && (
                  <ThreadRow
                    thread={item.thread}
                    tall={item.kind === "person"}
                    label={item.kind === "person" ? item.label : undefined}
                    isCurrent={isCurrent}
                    isChecked={checkedIds.has(item.thread.threadId)}
                    onClick={handleRowClick}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
