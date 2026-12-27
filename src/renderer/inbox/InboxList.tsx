import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { INBOX_TAB_ID, type InboxSplit, type LocalDraft } from "../../shared/types";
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
import { openThread, removeTab, toggleGroup } from "./actions";
import type { InboxModel, MailGroup } from "./inbox-model";
import type { KeyLabel } from "./key-email";
import { shortDate } from "./short-date";
import { ThreadRow } from "./ThreadRow";

type Item =
  | { kind: "heading"; text: string }
  | { kind: "thread"; thread: EmailThread; needsYou?: boolean; label?: KeyLabel }
  | { kind: "draft"; draft: LocalDraft }
  | { kind: "rule" }
  | { kind: "group"; group: MailGroup; isOpen: boolean };

// Must match the heights in inbox.css
const HEIGHT: Record<Item["kind"], number> = {
  heading: 48,
  thread: 59,
  draft: 59,
  rule: 25,
  group: 30,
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

function inboxHeading({ needsYou, unsorted }: InboxModel): string {
  const count = countPeople(needsYou);
  if (count > 0) {
    return `${NUMBERS[count] ?? count} ${count === 1 ? "person needs" : "people need"} you`;
  }
  // Someone may be waiting in there, so it is too early to say all clear
  return unsorted.length > 0 ? "Not sorted yet" : "All clear";
}

function inboxItems(inbox: InboxModel, drafts: LocalDraft[], openGroup: string | null): Item[] {
  const section = (text: string, items: Item[]): Item[] =>
    items.length > 0 ? [{ kind: "heading", text }, ...items] : [];
  const rows = (threads: EmailThread[]) =>
    threads.map((thread): Item => ({ kind: "thread", thread }));

  const items: Item[] = [
    ...inbox.needsYou.map(
      (thread): Item => ({
        kind: "thread",
        thread,
        needsYou: true,
        label: inbox.keyEmails.get(thread.threadId),
      }),
    ),
    // With nobody waiting, the heading above the list already says this
    ...(inbox.needsYou.length === 0
      ? rows(inbox.unsorted)
      : section("Not sorted yet", rows(inbox.unsorted))),
    ...section("Worth a look", rows(inbox.worthALook)),
    ...section(
      "Drafts you started",
      drafts.map((draft): Item => ({ kind: "draft", draft })),
    ),
  ];
  const groups = inbox.groups.flatMap((group): Item[] => {
    const isOpen = group.id === openGroup;
    return [{ kind: "group", group, isOpen }, ...(isOpen ? rows(group.threads) : [])];
  });
  return items.length > 0 && groups.length > 0
    ? [...items, { kind: "rule" }, ...groups]
    : [...items, ...groups];
}

function GroupRow({ group, isOpen }: { group: MailGroup; isOpen: boolean }) {
  // Named, so someone filed here by mistake can be spotted without opening it
  const names =
    group.id === "good-to-know"
      ? [
          ...new Set(group.threads.map((t) => getSenderIdentity({ from: t.displaySender }).name)),
        ].join(", ")
      : null;
  return (
    <div className="inbox-group" data-open={isOpen}>
      <button onClick={() => toggleGroup(group)} aria-expanded={isOpen}>
        {group.label}
        {names && <span>{names}</span>}
      </button>
      <button
        onClick={() => archiveThreads(group.threads)}
        aria-label={`Archive all in ${group.label}`}
      >
        Archive all
      </button>
      <span>{group.threads.length}</span>
    </div>
  );
}

function DraftRow({ draft }: { draft: LocalDraft }) {
  return (
    <button className="inbox-row" onClick={() => openLocalDraft(draft)}>
      <b>{draft.to[0] ? getSenderIdentity({ from: draft.to[0] }).name : "No one yet"}</b>
      <time>{shortDate(draft.updatedAt)}</time>
      <span>{draft.subject || draft.bodyText || "No subject"}</span>
    </button>
  );
}

function ListHeading({ inbox, tab }: { inbox: InboxModel; tab: InboxSplit | undefined }) {
  const splitId = useAppStore((s) => s.currentSplitId);
  const hasEmails = useAppStore((s) => s.emails.length > 0);
  const progress = useAppStore((s) =>
    Object.values(s.syncProgress).find((p) => p && p.fetched < p.total),
  );
  if (tab) {
    return (
      <div className="inbox-say">
        <h2>{tab.name}</h2>
        <button onClick={() => void removeTab(tab)}>Remove this tab</button>
      </div>
    );
  }
  const text = isPlainList(splitId)
    ? splitId === "__sent__"
      ? "Sent"
      : "Snoozed"
    : hasEmails
      ? inboxHeading(inbox)
      : "Getting your mail";
  return (
    <div className="inbox-say">
      <h2 aria-live="polite">{text}</h2>
      {progress && (
        <p>
          {progress.fetched.toLocaleString()} of {progress.total.toLocaleString()}
        </p>
      )}
    </div>
  );
}

function handleRowClick(thread: EmailThread, event: MouseEvent): void {
  const state = useAppStore.getState();
  const onCheck = event.target instanceof Element && event.target.closest(".inbox-check") !== null;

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
  if (event.metaKey || event.ctrlKey || onCheck) {
    state.toggleThreadSelected(thread.threadId);
    return;
  }
  if (state.selectedThreadIds.size > 0) state.clearSelectedThreads();
  openThread(thread);
}

export function InboxList({ isHidden }: { isHidden: boolean }) {
  const inbox = useAppStore(selectInbox);
  const { threads: listed } = useAppStore(selectSplitFilteredThreads);
  const splitId = useAppStore((s) => s.currentSplitId);
  const openGroup = useAppStore((s) => s.openMailGroup);
  const accountId = useAppStore((s) => s.currentAccountId);
  const localDrafts = useAppStore((s) => s.localDrafts);
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const checkedIds = useAppStore((s) => s.selectedThreadIds);
  const tab = inbox.tabs.find(({ split }) => split.id === inbox.activeTabId)?.split;
  const isPlain = isPlainList(splitId);
  const showsInbox = inbox.activeTabId === INBOX_TAB_ID && !isPlain;

  const items = useDeferredValue(
    useMemo(
      () =>
        showsInbox
          ? inboxItems(
              inbox,
              localDrafts.filter((draft) => !accountId || draft.accountId === accountId),
              openGroup,
            )
          : listed.map((thread): Item => ({ kind: "thread", thread })),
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

  return (
    <section
      className="inbox-list"
      aria-label="Email"
      style={{ display: isHidden ? "none" : undefined }}
    >
      <ListHeading inbox={inbox} tab={isPlain ? undefined : tab} />
      <div ref={scrollRef} className="inbox-scroll" data-testid="inbox-rows">
        {items.length === 0 && !showsInbox && (
          <p className="inbox-none">
            {isPlain ? "Nothing here." : "Nothing here yet. New mail that fits will land here."}
          </p>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {rows.map(({ index, key, start, size }) => {
            const item = items[index];
            if (!item) return null;
            return (
              <div
                key={key}
                className="inbox-item"
                style={{ height: size, transform: `translateY(${start}px)` }}
              >
                {item.kind === "heading" && <h3>{item.text}</h3>}
                {item.kind === "rule" && <hr />}
                {item.kind === "group" && <GroupRow group={item.group} isOpen={item.isOpen} />}
                {item.kind === "draft" && <DraftRow draft={item.draft} />}
                {item.kind === "thread" && (
                  <ThreadRow
                    thread={item.thread}
                    needsYou={item.needsYou}
                    label={item.label}
                    isCurrent={item.thread.threadId === selectedThreadId}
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
