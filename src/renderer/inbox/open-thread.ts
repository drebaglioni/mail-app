import { createSelector } from "reselect";
import { shallow } from "zustand/shallow";
import type { DashboardEmail, IpcResponse } from "../../shared/types";
import { selectAdvanceThreads, useAppStore } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { trackEvent } from "../services/posthog";
import { parseRecipientFirstNames } from "../utils/address-parsing";
import { selectSearchThreads } from "../utils/searchResults";
import { closeThread, markReadSoon, threadAfter } from "./actions";

type AppState = ReturnType<typeof useAppStore.getState>;

/** Every email of the open conversation that the app holds, oldest first. */
export const selectOpenEmails = createSelector(
  [
    (state: AppState) => state.emails,
    (state: AppState) => state.sentEmails,
    (state: AppState) => state.selectedThreadId,
  ],
  (emails, sentEmails, threadId) => {
    if (!threadId) return [];
    const found = new Map<string, DashboardEmail>();
    // The inbox's copy last, because that is the one kept up to date
    for (const list of [sentEmails, emails]) {
      for (const email of list) if (email.threadId === threadId) found.set(email.id, email);
    }
    return [...found.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  },
  { memoizeOptions: { resultEqualityCheck: shallow } },
);

/**
 * Gets every email of a conversation, from any of its ids, with what the app
 * doesn't hold yet. Null if there is no such email.
 */
export async function loadConversation(id: string): Promise<DashboardEmail[] | null> {
  const state = useAppStore.getState();
  const isIt = (email: DashboardEmail) => email.id === id || email.threadId === id;
  let known = state.emails.find(isIt) ?? state.sentEmails.find(isIt);
  if (!known) {
    const found: IpcResponse<DashboardEmail | null> = await window.api.gmail.getEmail(id);
    if (!found.success || !found.data) return null;
    known = found.data;
    state.addEmails([known]);
  }
  const { threadId, accountId } = known;
  if (accountId) {
    const thread: IpcResponse<DashboardEmail[]> = await window.api.emails.getThread(
      threadId,
      accountId,
    );
    if (thread.success) useAppStore.getState().addEmails(thread.data);
  }
  return selectOpenEmails({ ...useAppStore.getState(), selectedThreadId: threadId });
}

export function isStarred(emails: DashboardEmail[]): boolean {
  return emails.some((email) => email.labelIds?.includes("STARRED"));
}

export type ReplyMode = "reply" | "reply-all" | "forward";

/** The drafted reply in a conversation, and the email it is kept with. */
export function findDraft(
  emails: DashboardEmail[],
  wanted?: ReplyMode,
): { owner: DashboardEmail; mode: ReplyMode } | undefined {
  const ownLatest = Math.max(...emails.filter(isMine).map((email) => Date.parse(email.date)));
  const drafts = emails.flatMap((owner) => {
    const { body, attachments, composeMode, status } = owner.draft ?? {};
    if (!body && !attachments?.length) return [];
    // Answered since, maybe from a phone, so what Exo wrote would say it twice
    if (status !== "edited" && ownLatest > Date.parse(owner.date)) return [];
    const mode: ReplyMode =
      composeMode === "reply" || composeMode === "forward" ? composeMode : "reply-all";
    return [{ owner, mode }];
  });
  // A reply must not turn into a forward to someone else, or the reverse
  if (wanted) return drafts.find(({ mode }) => (mode === "forward") === (wanted === "forward"));
  return drafts.find(({ mode }) => mode !== "forward") ?? drafts[0];
}

/** Starts an answer to the open conversation, or goes on with the drafted one. */
export function writeReply(mode?: ReplyMode): void {
  const state = useAppStore.getState();
  const emails = selectOpenEmails(state);
  const target =
    emails.find((email) => email.id === state.focusedThreadEmailId) ?? replyTarget(emails);
  if (target) state.openCompose(mode ?? findDraft(emails)?.mode ?? "reply-all", target.id);
}

/** The email a reply goes to: the last one that isn't the user's own. */
export function replyTarget(emails: DashboardEmail[]): DashboardEmail | undefined {
  const received = emails.filter((email) => !isMine(email));
  return (received.length > 0 ? received : emails).at(-1);
}

export function isOwnAddress(address: string): boolean {
  const email = getSenderIdentity({ from: address }).email.toLowerCase();
  return useAppStore.getState().accounts.some((account) => account.email.toLowerCase() === email);
}

/** Someone's name, or what comes before the @, as in the list. */
export function nameInList(from: string): string {
  return getSenderIdentity({ from }).name.split("@")[0];
}

/** Who a conversation is with. */
export function nameOther(emails: DashboardEmail[]): string {
  const email = replyTarget(emails);
  if (!email) return "";
  return nameInList(isMine(email) ? email.to : email.from);
}

/** Who an email goes to, short enough for the column beside it. */
export function namePeople(addresses: string[], names?: Map<string, string>): string {
  const people = addresses.map((address) =>
    // Without a name, what comes before the @ says enough
    isOwnAddress(address)
      ? "you"
      : parseRecipientFirstNames(address, undefined, names)[0].split("@")[0],
  );
  return people.length > 3
    ? `${people.slice(0, 2).join(", ")}, ${people.length - 2} more`
    : people.join(", ");
}

export function isMine(email: DashboardEmail): boolean {
  if (email.labelIds?.includes("SENT")) return true;
  const account = useAppStore.getState().accounts.find(({ id }) => id === email.accountId);
  return account?.email.toLowerCase() === getSenderIdentity(email).email.toLowerCase();
}

function removeOpenThread(
  type: "archive" | "trash" | "block",
  extra: { blockedSender?: string } = {},
): void {
  const state = useAppStore.getState();
  const emails = selectOpenEmails(state);
  const { selectedThreadId: threadId } = state;
  const accountId = emails[0]?.accountId;
  if (!threadId || !accountId) return;

  const isSearching = state.activeSearchQuery !== null;
  const next = threadAfter(
    isSearching ? selectSearchThreads(state) : selectAdvanceThreads(state),
    threadId,
  );
  if (isSearching) {
    for (const { id } of emails) state.removeSearchResult(id);
    if (next) state.addEmails(next.emails);
  }
  state.closeCompose();
  state.removeEmailsAndAdvance(
    emails.map((email) => email.id),
    next?.threadId ?? null,
    next?.latestEmail.id ?? null,
  );
  if (next) markReadSoon(next.threadId);
  state.addUndoAction({
    id: `${type}-${threadId}-${Date.now()}`,
    type,
    threadCount: 1,
    accountId,
    emails,
    scheduledAt: Date.now(),
    delayMs: 5000,
    ...extra,
  });
}

export function archiveOpenThread(): void {
  removeOpenThread("archive");
  trackEvent("email_archived", { thread_count: 1, source: "reader" });
}

export function deleteOpenThread(): void {
  removeOpenThread("trash");
  trackEvent("email_trashed", { thread_count: 1, source: "reader" });
}

/** Deletes the open email and everything else its sender sent, now and later. */
export function blockSender(address: string): void {
  removeOpenThread("block", { blockedSender: address.trim().toLowerCase() });
}

function changeLabels(
  type: "mark-unread" | "star" | "unstar",
  emails: DashboardEmail[],
  change: (labels: string[]) => string[],
): void {
  const accountId = emails[0]?.accountId;
  if (!accountId) return;
  const { updateEmail, addUndoAction } = useAppStore.getState();
  const previousLabels: Record<string, string[]> = {};
  for (const email of emails) {
    const labels = email.labelIds ?? ["INBOX"];
    previousLabels[email.id] = labels;
    updateEmail(email.id, { labelIds: change(labels) });
  }
  addUndoAction({
    id: `${type}-${emails[0].threadId}-${Date.now()}`,
    type,
    threadCount: 1,
    accountId,
    emails,
    scheduledAt: Date.now(),
    delayMs: 5000,
    previousLabels,
  });
}

/** Marks it unread and closes it, since looking at it again would undo that. */
export function markOpenThreadUnread(): void {
  const state = useAppStore.getState();
  const latest = selectOpenEmails(state).at(-1);
  if (!latest) return;
  closeThread();
  if (!latest.labelIds?.includes("UNREAD")) {
    changeLabels("mark-unread", [latest], (labels) => [...labels, "UNREAD"]);
  }
}

export function toggleStar(): void {
  const emails = selectOpenEmails(useAppStore.getState());
  const latest = emails.at(-1);
  if (!latest) return;
  if (isStarred(emails)) {
    changeLabels(
      "unstar",
      emails.filter((email) => email.labelIds?.includes("STARRED")),
      (labels) => labels.filter((label) => label !== "STARRED"),
    );
  } else {
    changeLabels("star", [latest], (labels) => [...labels, "STARRED"]);
  }
}
