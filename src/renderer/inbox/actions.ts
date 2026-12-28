import {
  INBOX_TAB_ID,
  type DashboardEmail,
  type InboxSplit,
  type IpcResponse,
  type SnoozedEmail,
} from "../../shared/types";
import { isPlainList, selectInbox, useAppStore, type EmailThread } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { trackEvent } from "../services/posthog";
import { useNotice } from "./notice";
import type { MailGroup } from "./inbox-model";

/** Asks an open new message to save itself as a draft and close. */
export const CLOSE_COMPOSE_EVENT = "exo-close-compose";

export function isWritingNewEmail(): boolean {
  const { composeState } = useAppStore.getState();
  return composeState?.isOpen === true && composeState.mode === "new";
}

/** Puts away whatever is being written. It is saved as a draft. */
export function leaveWriting(): void {
  if (isWritingNewEmail()) window.dispatchEvent(new Event(CLOSE_COMPOSE_EVENT));
  else useAppStore.getState().closeCompose();
}

/** Puts a thread on screen without counting it as read. */
export function showThread(thread: EmailThread): void {
  const { emails, addEmails } = useAppStore.getState();
  // A search result can come straight from Gmail, so the app may not hold it yet
  if (!emails.some((email) => email.id === thread.latestEmail.id)) addEmails(thread.emails);
  useAppStore.setState({
    selectedDraftId: null,
    selectedThreadId: thread.threadId,
    selectedEmailId: thread.latestEmail.id,
    focusedThreadEmailId: null,
  });
}

export function openThread(thread: EmailThread): void {
  leaveWriting();
  showThread(thread);
  markReadSoon(thread.threadId);
}

/** Opens a suggestion, which can be mail the app has yet to fetch. */
export function openFound({ id, threadId }: { id: string; threadId: string }): void {
  leaveWriting();
  useAppStore.setState({
    selectedDraftId: null,
    selectedThreadId: threadId,
    selectedEmailId: id,
    focusedThreadEmailId: null,
  });
  markReadSoon(threadId);
}

let marking: number | undefined;

/**
 * Marks a thread read once it is on screen and the app has nothing better to
 * do. It re-sorts the inbox, which would hold up showing the email, and someone
 * skipping past it hasn't read it.
 */
export function markReadSoon(threadId: string): void {
  stopMarkingRead();
  marking = requestIdleCallback(
    () => {
      const { selectedThreadId, markThreadAsRead } = useAppStore.getState();
      if (selectedThreadId === threadId) markThreadAsRead(threadId);
    },
    { timeout: 500 },
  );
}

export function stopMarkingRead(): void {
  if (marking !== undefined) cancelIdleCallback(marking);
}

export function closeThread(): void {
  stopMarkingRead();
  useAppStore.setState({
    selectedThreadId: null,
    selectedEmailId: null,
    selectedDraftId: null,
    focusedThreadEmailId: null,
    composeState: null,
    showMoveMenu: false,
  });
}

/** Back to the inbox. An email that is in its list too stays open. */
export function leaveSearch(): void {
  const { closeSearch, clearActiveSearch, selectedThreadId } = useAppStore.getState();
  closeSearch();
  clearActiveSearch();
  const isListed = selectInbox(useAppStore.getState()).visible.some(
    (thread) => thread.threadId === selectedThreadId,
  );
  if (!isListed) closeThread();
}

/** The thread that takes the place of `threadId` once that one is dealt with. */
export function threadAfter(threads: EmailThread[], threadId: string): EmailThread | undefined {
  const index = threads.findIndex((thread) => thread.threadId === threadId);
  const rest = threads.filter((thread) => thread.threadId !== threadId);
  return rest[Math.min(Math.max(index, 0), rest.length - 1)];
}

/** Moves on from `threadId` within `threads`, or closes it if it was the last. */
export function openNextThread(threads: EmailThread[], threadId: string): void {
  const next = threadAfter(threads, threadId);
  if (next) openThread(next);
  else closeThread();
}

function reportFailure(what: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  useAppStore.getState().setError(`${what}: ${detail}`);
}

/** Waits for a saved change; null means it failed and the user has been told. */
async function call<T>(
  what: string,
  request: Promise<IpcResponse<T>>,
): Promise<{ data: T } | null> {
  try {
    const response = await request;
    if (response.success) return response;
    reportFailure(what, response.error);
  } catch (error) {
    reportFailure(what, error);
  }
  return null;
}

export async function snoozeEmail(
  email: DashboardEmail,
  accountId: string,
  until: number,
): Promise<SnoozedEmail | null> {
  const saved = await call<SnoozedEmail>(
    "Couldn’t snooze",
    window.api.snooze.snooze(email.id, email.threadId, accountId, until),
  );
  if (!saved) return null;
  trackEvent("email_snoozed");
  return saved.data;
}

/** Takes a snooze back, so that the thread is where it was before. */
export async function undoSnooze(threadId: string, accountId: string): Promise<void> {
  const store = useAppStore.getState();
  const returnedAt = store.unsnoozedReturnTimes.get(threadId);
  store.removeSnoozedThread(threadId);
  await call("Couldn’t undo the snooze", window.api.snooze.unsnooze(threadId, accountId));
  // It counts as back from its snooze now, which puts it at the top as if it were new
  if (returnedAt === undefined) store.removeRecentlyUnsnoozedThread(threadId);
  else store.addRecentlyUnsnoozedThread(threadId, returnedAt);
}

/**
 * Corrects whether someone is waiting on the user. Saved only once it can't be
 * undone, because saving also teaches Exo and a slip shouldn't.
 */
export function setNeedsYou(thread: EmailThread, needsReply: boolean): void {
  const email = thread.latestReceivedEmail;
  const before = email.analysis;
  const { updateEmail, selectedThreadId, activeSearchQuery } = useAppStore.getState();
  const { needsYou } = selectInbox(useAppStore.getState());

  const analysis: DashboardEmail["analysis"] = {
    ...before,
    // Without a reason of its own, the list shows the start of the email
    reason: needsReply ? "" : (before?.reason ?? ""),
    analyzedAt: before?.analyzedAt ?? Date.now(),
    needsReply,
  };
  updateEmail(email.id, { analysis });
  // Still a result of the open search, so there it stays on screen
  if (!needsReply && selectedThreadId === thread.threadId && activeSearchQuery === null) {
    openNextThread(needsYou, thread.threadId);
  }

  useNotice.getState().showNotice({
    text: needsReply ? "Marked as needs reply" : "Marked as no reply needed",
    undo: () => {
      updateEmail(email.id, { analysis: before });
      openThread(thread);
    },
    commit: () => {
      void call(
        "Couldn’t save",
        window.api.analysis.overridePriority(
          email.id,
          needsReply,
          undefined,
          needsReply ? "The user marked it as needing a reply" : analysis.reason,
        ),
      );
    },
  });
}

/** Puts a thread in a tab by hand. Null leaves it to the rules of the tabs again. */
export function assignTab(thread: EmailThread, tabId: string | null): void {
  const { assignThreadToSplit, clearThreadSplitAssignment } = useAppStore.getState();
  const { accountId } = thread.latestEmail;
  const { threadId } = thread;
  if (!accountId) return;
  if (tabId === null) {
    clearThreadSplitAssignment(threadId);
    void call(
      "Couldn’t move the email",
      window.api.splits.clearThreadAssignment(accountId, threadId),
    );
  } else {
    assignThreadToSplit(threadId, tabId);
    void call(
      "Couldn’t move the email",
      window.api.splits.assignThread(accountId, threadId, tabId),
    );
  }
}

function withSender(split: InboxSplit, sender: string): InboxSplit["conditions"] {
  const index = split.conditions.findIndex((c) => c.type === "from" && !c.negate);
  if (index === -1) return [...split.conditions, { type: "from", value: sender }];
  return split.conditions.map((condition, i) =>
    i === index ? { ...condition, value: `${condition.value}, ${sender}` } : condition,
  );
}

async function updateTabConditions(
  split: InboxSplit,
  conditions: InboxSplit["conditions"],
): Promise<void> {
  const saved = await call(
    `Couldn’t change ${split.name}`,
    window.api.splits.update(split.id, { conditions }),
  );
  if (!saved) return;
  const { splits, setSplits } = useAppStore.getState();
  setSplits(splits.map((s) => (s.id === split.id ? { ...s, conditions } : s)));
}

/** Puts a thread in a tab, or back in the inbox. */
export function moveThread(thread: EmailThread, target: InboxSplit | "inbox"): void {
  const { splitAssignments, selectedThreadId, activeSearchQuery } = useAppStore.getState();
  const before = splitAssignments.get(thread.threadId) ?? null;
  const visibleBefore = selectInbox(useAppStore.getState()).visible;

  assignTab(thread, target === "inbox" ? INBOX_TAB_ID : target.id);
  const stillVisible = selectInbox(useAppStore.getState()).visible.some(
    (t) => t.threadId === thread.threadId,
  );
  if (!stillVisible && selectedThreadId === thread.threadId && activeSearchQuery === null) {
    openNextThread(visibleBefore, thread.threadId);
  }

  const { name, email: sender } = getSenderIdentity(thread.latestReceivedEmail);
  // With "match all" rules, adding a sender would narrow the tab instead.
  const canRemember = target !== "inbox" && target.conditionLogic === "or" && sender.includes("@");
  useNotice.getState().showNotice({
    text:
      target === "inbox"
        ? "Moved to Inbox"
        : stillVisible
          ? `Also in ${target.name}`
          : `Moved to ${target.name}`,
    undo: () => {
      assignTab(thread, before);
      openThread(thread);
    },
    extra: canRemember
      ? {
          label: `Always for ${name}`,
          run: () => {
            void updateTabConditions(target, withSender(target, sender));
            useNotice.getState().showNotice({
              text: `${name} now goes to ${target.name}`,
              undo: () => void updateTabConditions(target, target.conditions),
            });
          },
        }
      : undefined,
  });
}

export async function createTab(tab: Omit<InboxSplit, "id">): Promise<InboxSplit | null> {
  const saved = await call<InboxSplit>("Couldn’t create the tab", window.api.splits.create(tab));
  if (!saved) return null;
  const { splits, setSplits } = useAppStore.getState();
  setSplits([...splits, saved.data]);
  return saved.data;
}

export async function removeTab(tab: InboxSplit): Promise<void> {
  const { splits, setSplits, splitAssignments, setCurrentSplitId } = useAppStore.getState();
  const removed = await call(`Couldn’t remove ${tab.name}`, window.api.splits.delete(tab.id));
  if (!removed) return;

  // The threads the user had moved there by hand, to put back on undo
  const { emails } = useAppStore.getState();
  const moved = [...splitAssignments].flatMap(([threadId, tabId]) => {
    const accountId = emails.find((email) => email.threadId === threadId)?.accountId;
    return tabId === tab.id && accountId ? [{ threadId, accountId }] : [];
  });
  setSplits(splits.filter((split) => split.id !== tab.id));
  for (const { threadId } of moved) useAppStore.getState().clearThreadSplitAssignment(threadId);
  setCurrentSplitId(INBOX_TAB_ID);
  closeThread();

  useNotice.getState().showNotice({
    text: `Removed ${tab.name}`,
    undo: () => {
      void createTab(tab).then((restored) => {
        if (!restored) return;
        for (const { threadId, accountId } of moved) {
          useAppStore.getState().assignThreadToSplit(threadId, restored.id);
          void call(
            "Couldn’t move the email",
            window.api.splits.assignThread(accountId, threadId, restored.id),
          );
        }
      });
    },
  });
}

export function toggleGroup(group: MailGroup): void {
  const { openMailGroup, setOpenMailGroup } = useAppStore.getState();
  setOpenMailGroup(openMailGroup === group.id ? null : group.id);
}

/** Opens a tab with nothing selected. The inbox then picks what to open. */
export function openTab(splitId: string): void {
  const state = useAppStore.getState();
  const isSearching = state.activeSearchQuery !== null;
  const isOpen = !isPlainList(state.currentSplitId) && selectInbox(state).activeTabId === splitId;
  if (isOpen && !isSearching) return;
  leaveWriting();
  if (isSearching) state.clearActiveSearch();
  state.closeSearch();
  state.setCurrentSplitId(splitId);
  state.clearSelectedThreads();
  closeThread();
}
