import type { AgentAnswer, AgentInput } from "../../shared/agent-tools";
import { ALL_ACCOUNTS, INBOX_TAB_ID } from "../../shared/types";
import { formatSnoozeTime } from "../components/SnoozeMenu";
import { assignTab, snoozeEmail, undoSnooze } from "../inbox/actions";
import { threadNeedsYou } from "../inbox/inbox-model";
import { nameInList } from "../inbox/open-thread";
import { useAppStore, type EmailThread } from "../store";
import { announce } from "./announce";
import { Refusal } from "./refusal";
import { inInbox, openConversation } from "./show";

const YEAR_MS = 366 * 86_400_000;

/** "3 emails", or whose it is if there is only one. */
const nameEmails = ([{ displaySender }]: EmailThread[], count: number) =>
  count > 1 ? `${count} emails` : `${nameInList(displaySender)}’s email`;
const threadIds = (threads: EmailThread[]) => threads.map(({ threadId }) => threadId);

async function snoozeThread({ latestEmail }: EmailThread, until: number): Promise<boolean> {
  const snoozed = await snoozeEmail(latestEmail, latestEmail.accountId ?? "", until);
  if (snoozed) useAppStore.getState().addSnoozedThread(snoozed);
  return snoozed !== null;
}

const inSentence = (time: string) => time.replace(/^To(day|morrow)/, "to$1");

export async function snooze(
  { ids, until }: AgentInput<"snooze">,
  agent: string,
): Promise<AgentAnswer> {
  const at = new Date(until).getTime();
  if (Number.isNaN(at)) throw new Refusal(`${until} is not a time.`);
  if (at <= Date.now()) throw new Refusal(`${until} has passed.`);
  if (at > Date.now() + YEAR_MS) throw new Refusal("Exo can snooze for a year at most.");

  const threads = inInbox(ids);
  const { snoozedThreads: before } = useAppStore.getState();
  const isSnoozed = await Promise.all(threads.map((thread) => snoozeThread(thread, at)));
  const done = threads.filter((_, index) => isSnoozed[index]);
  if (done.length === 0) throw new Refusal("Exo couldn't snooze it.");

  announce({
    agent,
    kind: `snooze ${at}`,
    describe: (count) =>
      `snoozed ${nameEmails(done, count)} until ${inSentence(formatSnoozeTime(at))}`,
    ids: threadIds(done),
    undo: () =>
      Promise.all(
        done.map((thread) => {
          const earlier = before.get(thread.threadId);
          return earlier
            ? snoozeThread(thread, earlier.snoozeUntil)
            : undoSnooze(thread.threadId, thread.latestEmail.accountId ?? "");
        }),
      ),
    show: () => openConversation(done[0].emails),
  });
  if (done.length < threads.length) {
    throw new Refusal(`Exo could only snooze ${done.length} of ${threads.length}.`);
  }
  return { note: "Done. The user can undo it in Exo." };
}

export function moveToTab(
  { ids, tab: name }: AgentInput<"move_to_tab">,
  agent: string,
): AgentAnswer {
  const { splits, splitAssignments: before } = useAppStore.getState();
  const inbox = { id: INBOX_TAB_ID, name: "Inbox" };
  const moves = inInbox(ids).map((thread) => {
    const { accountId } = thread.latestEmail;
    const tabs = splits.filter((tab) => [ALL_ACCOUNTS, accountId].includes(tab.accountId));
    const tab = [inbox, ...tabs].find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!tab) {
      const names = [inbox, ...tabs].map((t) => t.name).join(", ");
      throw new Refusal(`Nothing was moved, because there is no tab ${name}. There are: ${names}.`);
    }
    return { thread, tab };
  });
  for (const { thread, tab } of moves) assignTab(thread, tab.id);

  const threads = moves.map(({ thread }) => thread);
  const [{ tab }] = moves;
  announce({
    agent,
    kind: `move ${tab.name}`,
    describe: (count) => `moved ${nameEmails(threads, count)} to ${tab.name}`,
    ids: threadIds(threads),
    undo: () => {
      for (const thread of threads) assignTab(thread, before.get(thread.threadId) ?? null);
    },
    show: () => openConversation(threads[0].emails),
  });
  const isAlsoInInbox = tab.id !== INBOX_TAB_ID && threads.some(threadNeedsYou);
  return {
    note: `Done. The user can undo it in Exo.${
      isAlsoInInbox ? " What needs a reply stays in the inbox too." : ""
    }`,
  };
}
