import type { EmailThread } from "../store";
import {
  HEURISTIC_ANALYSIS_REASON,
  INBOX_TAB_ID,
  type AutomatedCategory,
  type InboxSplit,
} from "../../shared/types";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { threadMatchesSplit } from "../utils/split-conditions";
import { pickKeyEmails, type KeyLabel } from "./key-email";

export type MailGroupId = "older" | "replied" | AutomatedCategory;
export type MailGroup = { id: MailGroupId; label: string; threads: EmailThread[] };

export type InboxModel = {
  tabs: Array<{ split: InboxSplit; count: number }>;
  /** INBOX_TAB_ID or the id of one of `tabs`. */
  activeTabId: string;
  needsYou: EmailThread[];
  keyEmails: Map<string, KeyLabel>;
  /**
   * Worth a line of its own, though nobody is waiting: this week's mail from
   * people, what came back from snooze, automated mail that is urgent, such as
   * a declined card, and mail Exo hasn't sorted, so that a failure hides nothing.
   */
  others: EmailThread[];
  /** Everything that can wait, folded into one line per kind. */
  groups: MailGroup[];
  /** Mail in the open tab; empty while the inbox itself is open. */
  tabThreads: EmailThread[];
  /** Everything on screen, in order. This is what J and K move through. */
  visible: EmailThread[];
};

const GROUPS: Array<{ id: MailGroupId; label: string }> = [
  { id: "notifications", label: "Notifications" },
  { id: "newsletters", label: "Newsletters" },
  { id: "orders", label: "Orders" },
  { id: "receipts", label: "Receipts" },
  { id: "travel", label: "Travel" },
  { id: "other", label: "Automated" },
  { id: "replied", label: "Replied" },
  { id: "older", label: "Older" },
];
const WEEK_MS = 7 * 86_400_000;

/** Whether someone is waiting on the user. The one question the inbox is built on. */
export function threadNeedsYou(thread: EmailThread): boolean {
  return thread.analysis?.needsReply === true && !thread.userReplied;
}

/** What the sender wants. Until Exo has worked it out, the closest thing there is. */
export function wantsOf({ analysis, latestReceivedEmail, subject }: EmailThread): string {
  if (analysis?.wants) return analysis.wants;
  if (analysis?.reason && analysis.reason !== HEURISTIC_ANALYSIS_REASON) return analysis.reason;
  return decodeHtmlEntities(latestReceivedEmail.snippet ?? subject);
}

/** The sentence in the thread's last email that says what is wanted, if one does. */
export function askIn(thread: EmailThread | undefined): string | undefined {
  return (thread && threadNeedsYou(thread) && thread.analysis?.ask) || undefined;
}

/** Where mail nobody is waiting on goes; null means a line of its own. */
function groupIdFor(
  { analysis, userReplied, latestReceivedDate }: EmailThread,
  now: Date,
): MailGroupId | null {
  if (userReplied) return "replied";
  if (!analysis) return null;
  if (analysis.senderType === "automated") {
    return analysis.priority === "high" ? null : (analysis.automatedCategory ?? "other");
  }
  return now.getTime() - latestReceivedDate < WEEK_MS ? null : "older";
}

export function buildInbox({
  threads,
  splits,
  tabId,
  assignments,
  returnedFromSnooze,
  openGroup,
  now,
}: {
  /** Inbox threads, newest first, without snoozed ones. */
  threads: EmailThread[];
  splits: InboxSplit[];
  tabId: string | null;
  /** threadId → tab the user moved it to. */
  assignments: Map<string, string>;
  /** threadId → when it came back. */
  returnedFromSnooze: Map<string, number>;
  openGroup: MailGroupId | null;
  now: Date;
}): InboxModel {
  const sortedSplits = [...splits].sort((a, b) => a.order - b.order);
  const byTab = new Map<string, EmailThread[]>(sortedSplits.map((split) => [split.id, []]));
  const needsYou: EmailThread[] = [];
  const others: EmailThread[] = [];
  const byGroup = new Map<MailGroupId, EmailThread[]>();

  const sinceReturn = (thread: EmailThread) =>
    returnedFromSnooze.get(thread.threadId) ?? thread.latestReceivedDate;
  const ordered =
    returnedFromSnooze.size === 0
      ? threads
      : [...threads].sort((a, b) => sinceReturn(b) - sinceReturn(a));

  for (const thread of ordered) {
    const movedTo = assignments.get(thread.threadId);
    const tabs = sortedSplits.filter((split) =>
      movedTo === undefined ? threadMatchesSplit(thread.latestEmail, split) : movedTo === split.id,
    );
    for (const tab of tabs) byTab.get(tab.id)?.push(thread);

    // Whatever tab it is in, mail that needs an answer also stays here.
    if (threadNeedsYou(thread)) {
      needsYou.push(thread);
      continue;
    }
    const isBack = returnedFromSnooze.has(thread.threadId);
    if (!isBack && tabs.some((tab) => tab.exclusive || movedTo === tab.id)) continue;

    const groupId = isBack ? null : groupIdFor(thread, now);
    if (groupId === null) {
      others.push(thread);
      continue;
    }
    const group = byGroup.get(groupId);
    if (group) group.push(thread);
    else byGroup.set(groupId, [thread]);
  }

  const keyEmails = pickKeyEmails(needsYou, now);
  const byId = new Map(needsYou.map((thread) => [thread.threadId, thread]));
  const needsYouByUrgency = [
    ...[...keyEmails.keys()].flatMap((threadId) => byId.get(threadId) ?? []),
    ...needsYou.filter((thread) => !keyEmails.has(thread.threadId)),
  ];

  const groups = GROUPS.flatMap(({ id, label }) => {
    const members = byGroup.get(id);
    return members ? [{ id, label, threads: members }] : [];
  });

  // Unknown ids (a removed tab, or one only the old look has) mean the inbox.
  const tabThreads = tabId === null ? undefined : byTab.get(tabId);

  return {
    tabs: sortedSplits.map((split) => ({ split, count: byTab.get(split.id)?.length ?? 0 })),
    activeTabId: tabThreads && tabId !== null ? tabId : INBOX_TAB_ID,
    needsYou: needsYouByUrgency,
    keyEmails,
    others,
    groups,
    tabThreads: tabThreads ?? [],
    visible: tabThreads ?? [
      ...needsYouByUrgency,
      ...others,
      ...groups.flatMap((group) => (group.id === openGroup ? group.threads : [])),
    ],
  };
}
