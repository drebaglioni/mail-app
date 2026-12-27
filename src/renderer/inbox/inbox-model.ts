import type { EmailThread } from "../store";
import { INBOX_TAB_ID, type AutomatedCategory, type InboxSplit } from "../../shared/types";
import { threadMatchesSplit } from "../utils/split-conditions";
import type { Ask } from "./email-page";
import { pickKeyEmails, type KeyLabel } from "./key-email";

export type MailGroupId = "good-to-know" | "replied" | AutomatedCategory;
export type MailGroup = { id: MailGroupId; label: string; threads: EmailThread[] };

export type InboxModel = {
  tabs: Array<{ split: InboxSplit; count: number }>;
  /** INBOX_TAB_ID or the id of one of `tabs`. */
  activeTabId: string;
  needsYou: EmailThread[];
  keyEmails: Map<string, KeyLabel>;
  /** Back from snooze, or automated but urgent, such as a declined card. */
  worthALook: EmailThread[];
  /** Mail Exo hasn't read yet. Kept in sight so a sorting failure hides nothing. */
  unsorted: EmailThread[];
  /** Everything that can wait, folded into one line per kind. */
  groups: MailGroup[];
  /** Mail in the open tab; empty while the inbox itself is open. */
  tabThreads: EmailThread[];
  /** Everything on screen, in order. This is what J and K move through. */
  visible: EmailThread[];
};

const GROUPS: Array<{ id: MailGroupId; label: string }> = [
  { id: "good-to-know", label: "Good to know" },
  { id: "notifications", label: "Notifications" },
  { id: "newsletters", label: "Newsletters" },
  { id: "orders", label: "Orders" },
  { id: "receipts", label: "Receipts" },
  { id: "travel", label: "Travel" },
  { id: "other", label: "Other automated mail" },
  { id: "replied", label: "You replied" },
];

/** Whether someone is waiting on the user. The one question the inbox is built on. */
export function threadNeedsYou(thread: EmailThread): boolean {
  return thread.analysis?.needsReply === true && !thread.userReplied;
}

/** The sentence to highlight in the thread's last email, if one says what is wanted. */
export function askIn(
  thread: EmailThread | undefined,
  keyEmails: Map<string, KeyLabel>,
): Ask | undefined {
  const quote = thread && threadNeedsYou(thread) && thread.analysis?.ask;
  return quote ? { quote, tone: keyEmails.get(thread.threadId)?.tone } : undefined;
}

function groupIdFor(thread: EmailThread): MailGroupId {
  if (thread.userReplied) return "replied";
  if (thread.analysis?.senderType !== "automated") return "good-to-know";
  return thread.analysis.automatedCategory ?? "other";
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
  const worthALook: EmailThread[] = [];
  const unsorted: EmailThread[] = [];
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
    if (returnedFromSnooze.has(thread.threadId)) {
      worthALook.push(thread);
      continue;
    }
    if (tabs.some((tab) => tab.exclusive || movedTo === tab.id)) continue;

    const { analysis, userReplied } = thread;
    if (!analysis && !userReplied) {
      unsorted.push(thread);
    } else if (
      analysis?.senderType === "automated" &&
      analysis.priority === "high" &&
      !userReplied
    ) {
      worthALook.push(thread);
    } else {
      const groupId = groupIdFor(thread);
      const group = byGroup.get(groupId);
      if (group) group.push(thread);
      else byGroup.set(groupId, [thread]);
    }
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
    worthALook,
    unsorted,
    groups,
    tabThreads: tabThreads ?? [],
    visible: tabThreads ?? [
      ...needsYouByUrgency,
      ...worthALook,
      ...unsorted,
      ...groups.flatMap((group) => (group.id === openGroup ? group.threads : [])),
    ],
  };
}
