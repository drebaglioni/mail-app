import type { AgentAnswer, AgentInput } from "../../shared/agent-tools";
import { htmlToPlainText } from "../../shared/html-to-text";
import type { DashboardEmail, IpcResponse, Memory } from "../../shared/types";
import { findTotal, isReceipt } from "../inbox/facts";
import { wantsOf } from "../inbox/inbox-model";
import { keyLabelFor } from "../inbox/key-email";
import { findDraft, isMine, loadConversation, replyTarget } from "../inbox/open-thread";
import { findHere } from "../inbox/search";
import { isHtmlContent } from "../services/email-body-cache";
import { getSenderIdentity } from "../services/email-capsule";
import { splitQuotedContent } from "../services/quote-elision";
import { selectInbox, selectThreadedEmails, useAppStore, type EmailThread } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { searchGmail } from "../utils/gmail-search";
import { mergeAndThreadSearchResults } from "../utils/searchResults";
import { Refusal } from "./refusal";
import { localTime } from "./time";

const DAY_MS = 86_400_000;
// About 15,000 words. Longer conversations lose their oldest emails.
const MOST_TEXT = 60_000;

/** The inbox of every account together, whatever is on screen. */
const everything = () => ({
  ...useAppStore.getState(),
  currentAccountId: null,
  currentSplitId: null,
});

function describe(thread: EmailThread, isWaiting = false) {
  const { accounts, snoozedThreads } = useAppStore.getState();
  const { latestEmail, latestReceivedEmail: received } = thread;
  const reply = findDraft(thread.emails)?.owner.draft;
  const snoozed = snoozedThreads.get(thread.threadId);
  return {
    id: latestEmail.id,
    [isMine(received) ? "to" : "from"]: decodeHtmlEntities(thread.displaySender),
    account:
      accounts.length > 1
        ? accounts.find(({ id }) => id === latestEmail.accountId)?.email
        : undefined,
    subject: decodeHtmlEntities(thread.subject),
    date: localTime(thread.latestReceivedDate),
    is_unread: thread.isUnread || undefined,
    ...(isWaiting
      ? { wants: wantsOf(thread), flag: keyLabelFor(received, new Date())?.text }
      : { preview: decodeHtmlEntities(received.snippet ?? "") }),
    total: isReceipt(thread) ? (findTotal(received) ?? undefined) : undefined,
    reply: reply && (reply.status === "pending" ? "drafted" : "written by the user"),
    snoozed_until: snoozed && localTime(snoozed.snoozeUntil),
  };
}

/** What the inbox doesn't show itself: the tabs, what it folds away and snoozed mail. */
function otherLists(): Map<string, EmailThread[]> {
  const state = everything();
  const { tabs, groups } = selectInbox(state);
  const all = [
    ...tabs.map(({ split }) => ({
      name: split.name,
      threads: selectInbox({ ...state, currentSplitId: split.id }).tabThreads,
    })),
    ...groups.map(({ label, threads }) => ({ name: label, threads })),
    { name: "Snoozed", threads: selectThreadedEmails(state).snoozed },
  ];
  const lists = new Map<string, EmailThread[]>();
  // A tab and something folded away can have the same name, such as Receipts
  for (const { name, threads } of all) {
    lists.set(name, [...new Set([...(lists.get(name) ?? []), ...threads])]);
  }
  return lists;
}

export function listMail({ list, limit }: AgentInput<"list_mail">): AgentAnswer {
  const lists = otherLists();
  const part = (threads: EmailThread[], isWaiting?: boolean) => ({
    total: threads.length,
    mail: threads.slice(0, limit).map((thread) => describe(thread, isWaiting)),
  });
  if (list && list.toLowerCase() !== "inbox") {
    const found = [...lists].find(([name]) => name.toLowerCase() === list.toLowerCase());
    if (!found) {
      throw new Refusal(`There is no list ${list}. There are: ${[...lists.keys()].join(", ")}.`);
    }
    return { content: { list: found[0], ...part(found[1]) } };
  }

  const { needsYou, others, tabs } = selectInbox(everything());
  const now = new Date();
  const weekday = now.toLocaleDateString("en-US", { weekday: "long" });
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return {
    content: {
      now: `${weekday}, ${localTime(now.getTime())}, ${timeZone}`,
      needs_reply: part(needsYou, true),
      other: part(others),
      lists: Object.fromEntries([...lists].map(([name, threads]) => [name, threads.length])),
      tabs: ["Inbox", ...new Set(tabs.map(({ split }) => split.name))],
    },
  };
}

export async function conversationOf(id: string): Promise<DashboardEmail[]> {
  const emails = await loadConversation(id);
  if (!emails?.length) throw new Refusal(`There is no email ${id}. list_mail gives their ids.`);
  return emails;
}

function textOf({ body, snippet, subject }: DashboardEmail, isFirst: boolean): string {
  if (!body) return decodeHtmlEntities(snippet ?? "");
  // What an email quotes is in the ones before it. The first has none before it,
  // and a forward is all about what it quotes.
  const own =
    isFirst || /^(?:fwd?|fw):/i.test(subject) ? body : splitQuotedContent(body).newContent;
  return isHtmlContent(own) ? htmlToPlainText(own) : decodeHtmlEntities(own).trim();
}

export async function readConversation({
  id,
}: AgentInput<"read_conversation">): Promise<AgentAnswer> {
  const emails = await conversationOf(id);
  const [first] = emails;
  const { threadId, accountId } = first;

  let room = MOST_TEXT;
  const shown = [...emails].reverse().flatMap((email) => {
    if (room <= 0) return [];
    const text = textOf(email, email === first).slice(0, room);
    room -= text.length;
    return {
      id: email.id,
      from: email.from,
      to: email.to,
      cc: email.cc || undefined,
      date: localTime(email.date),
      text,
      attachments: email.attachments?.map(({ filename }) => filename),
    };
  });
  const drafted = findDraft(emails);
  const draft = drafted?.owner.draft;
  const snoozed = useAppStore.getState().snoozedThreads.get(threadId);

  const { email: sender } = getSenderIdentity(replyTarget(emails) ?? first);
  const saved: IpcResponse<Memory[]> = await window.api.memory.getForEmail(sender, accountId);
  const wishes = saved.success ? saved.data.map(({ content }) => `- ${content}`) : [];

  return {
    content: {
      subject: decodeHtmlEntities(first.subject),
      emails: shown.reverse(),
      earlier_emails_left_out: emails.length - shown.length || undefined,
      draft: draft && {
        kind: drafted?.mode,
        written_by: draft.status === "pending" ? "Exo or an agent" : "the user",
        text: draft.body,
      },
      snoozed_until: snoozed && localTime(snoozed.snoozeUntil),
    },
    note:
      wishes.length > 0
        ? `What the user has told Exo about mail like this:\n${wishes.join("\n")}`
        : undefined,
  };
}

export async function searchMail({
  query,
  limit,
}: AgentInput<"search_mail">): Promise<AgentAnswer> {
  const { accounts, isOnline } = useAppStore.getState();
  const accountIds = accounts.map(({ id }) => id);
  const [here, there] = await Promise.all([
    findHere(query, accountIds, limit),
    isOnline ? searchGmail(query, accountIds, limit) : null,
  ]);
  const found = mergeAndThreadSearchResults(here, there?.ok ? there.emails : []);
  return {
    content: { mail: found.slice(0, limit).map((thread) => describe(thread)) },
    note: there?.ok
      ? undefined
      : "Gmail couldn't be reached, so this is only what is on this computer.",
  };
}

type CalendarDay = {
  hasCalendarAccess: boolean;
  events: Array<{
    summary: string;
    start: string;
    end: string;
    isAllDay: boolean;
    isFree?: boolean;
    status: string;
    location?: string;
    calendarName: string;
  }>;
};

export async function readCalendar({
  day,
  days,
}: AgentInput<"read_calendar">): Promise<AgentAnswer> {
  // From noon, so that a day of 23 or 25 hours can't skip a date or repeat one
  const noon = new Date(`${day}T12:00`).getTime();
  if (Number.isNaN(noon)) throw new Refusal(`${day} is not a date.`);
  const dates = Array.from({ length: days }, (_, index) =>
    localTime(noon + index * DAY_MS).slice(0, 10),
  );
  const found: CalendarDay[] = await Promise.all(
    dates.map((date) => window.api.calendar.getEvents(date)),
  );
  if (!found.some(({ hasCalendarAccess }) => hasCalendarAccess)) {
    throw new Refusal("Exo can't see the user's calendar.");
  }
  return {
    content: found.map(({ events }, index) => ({
      day: dates[index],
      events: events.map((event) => ({
        title: event.summary,
        ...(event.isAllDay
          ? { is_all_day: true }
          : { start: localTime(event.start), end: localTime(event.end) }),
        is_free: event.isFree || undefined,
        status: event.status === "confirmed" ? undefined : event.status,
        location: event.location || undefined,
        calendar: event.calendarName,
      })),
    })),
  };
}
