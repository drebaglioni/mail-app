import type { AgentAnswer, AgentInput } from "../../shared/agent-tools";
import { draftBodyToHtml } from "../../shared/draft-utils";
import type { DashboardEmail, IpcResponse, LocalDraft } from "../../shared/types";
import { isWritingNewEmail, leaveWriting } from "../inbox/actions";
import { deleteLocalDraft, keepLocalDraft } from "../inbox/local-drafts";
import { findDraft, isMine, nameInList, namePeople, replyTarget } from "../inbox/open-thread";
import { selectEveryThread, useAppStore } from "../store";
import { announce } from "./announce";
import { conversationOf } from "./read";
import { Refusal } from "./refusal";
import { isNewEmailOpen, isWriting, openConversation, openNewEmail } from "./show";

type ReplyDraft = DashboardEmail["draft"];

/** False if it couldn't be saved. Then it isn't on screen either. */
async function saveReply(emailId: string, draft: ReplyDraft): Promise<boolean> {
  const { success }: IpcResponse<void> = await window.api.drafts.save(
    emailId,
    draft?.body ?? "",
    draft?.composeMode,
    draft?.to,
    draft?.cc,
    draft?.bcc,
    draft?.attachments,
    "pending",
  );
  if (success) useAppStore.getState().updateEmail(emailId, { draft });
  return success;
}

export async function writeReply(
  { id, text }: AgentInput<"write_reply">,
  agent: string,
): Promise<AgentAnswer> {
  const emails = await conversationOf(id);
  const latest = emails[emails.length - 1];
  const { threadId } = latest;
  const { selectedThreadId, snoozedThreadIds } = useAppStore.getState();
  const isOnScreen = selectedThreadId === threadId && !isWritingNewEmail();
  if (isOnScreen && isWriting()) {
    throw new Refusal("The user is writing here now. Give them your text instead.");
  }

  const existing = findDraft(emails, "reply-all")?.owner;
  // An email keeps one draft, and one of them may be a forward
  const owner = existing ?? [...emails].reverse().find(({ draft }) => !draft) ?? latest;
  const before = owner.draft;
  if (before && before.status !== "pending") {
    throw new Refusal("The user has written an answer here, and it stays. Give them your text.");
  }
  const isSaved = await saveReply(owner.id, {
    composeMode: "reply-all",
    ...existing?.draft,
    body: text,
    status: "pending",
    createdAt: Date.now(),
  });
  if (!isSaved) throw new Refusal("Exo couldn't save it.");
  const isUntouched = () => {
    const { emails: all } = useAppStore.getState();
    const draft = all.find((email) => email.id === owner.id)?.draft;
    return draft?.status === "pending" && draft.body === text;
  };

  const answered = replyTarget(emails) ?? latest;
  const name = nameInList(isMine(answered) ? answered.to : answered.from);
  announce({
    agent,
    kind: "reply",
    describe: (count) => (count === 1 ? `wrote a reply to ${name}` : `wrote ${count} replies`),
    ids: [threadId],
    undo: () => isUntouched() && saveReply(owner.id, before),
    show: isOnScreen ? undefined : () => openConversation(emails),
  });

  const isInInbox =
    !snoozedThreadIds.has(threadId) &&
    selectEveryThread(useAppStore.getState()).some((thread) => thread.threadId === threadId);
  return {
    note: `It is under the email in Exo, for the user to check and send.${
      isInInbox ? "" : " That email isn't in the inbox, so open it for them with show_in_exo."
    }`,
  };
}

type Content = Pick<LocalDraft, "to" | "cc" | "subject" | "bodyHtml" | "bodyText">;

/** Says the same of a text whether or not it has been open, which only changes its HTML. */
const fingerprint = ({ to, cc = [], subject, bodyHtml }: Content) =>
  JSON.stringify([to, cc, subject, bodyHtml.replace(/<[^>]*>|\s+/g, "")]);

/** The new emails of agents as they left them, to tell whether the user has changed one since. */
const written = new Map<string, string>();

const findNewEmail = (id: string) =>
  useAppStore.getState().localDrafts.find((draft) => draft.id === id);

/**
 * Changes an agent's email, or removes it if there is no content. False if the
 * user has changed it too, because then it stays.
 */
async function changeNewEmail(id: string, content: Content | null): Promise<boolean> {
  const isOpen = isNewEmailOpen(id);
  // This saves it, with whatever the user has changed in it
  if (isOpen) leaveWriting();
  const email = findNewEmail(id);
  const isUntouched = email !== undefined && written.get(id) === fingerprint(email);
  if (isUntouched && content) {
    written.set(id, fingerprint(content));
    await keepLocalDraft(id, email.accountId, { ...email, ...content });
  } else if (isUntouched) {
    deleteLocalDraft(id);
  }
  if (isOpen) openNewEmail(id);
  return isUntouched;
}

export async function writeEmail(
  { to, cc, subject, text, account, id }: AgentInput<"write_email">,
  agent: string,
): Promise<AgentAnswer> {
  const content = { to, cc, subject, bodyText: text, bodyHtml: draftBodyToHtml(text) };
  const tellUser = (emailId: string, before: Content | null) =>
    announce({
      agent,
      kind: "email",
      describe: (count) =>
        count === 1 ? `wrote an email to ${namePeople(to)}` : `wrote ${count} emails`,
      ids: [emailId],
      undo: () => changeNewEmail(emailId, before),
      show: isNewEmailOpen(emailId) ? undefined : () => void openNewEmail(emailId),
    });

  if (id) {
    const before = findNewEmail(id);
    if (!before || !written.has(id)) {
      throw new Refusal(`There is no email ${id} of yours. Leave out the id to write a new one.`);
    }
    const isClassic = useAppStore.getState().inboxDesign === "classic";
    if (isNewEmailOpen(id) && (isClassic || document.hasFocus())) {
      throw new Refusal("The user has it open now. Tell them what you would change.");
    }
    if (!(await changeNewEmail(id, content))) {
      throw new Refusal("The user has changed it, so it stays. Tell them what you would change.");
    }
    tellUser(id, before);
    return { note: "It is changed in Exo, for the user to check and send." };
  }

  const { accounts, currentAccountId } = useAppStore.getState();
  const from = account
    ? accounts.find(({ email }) => email.toLowerCase() === account.toLowerCase())
    : (accounts.find((a) => a.id === currentAccountId) ??
      accounts.find((a) => a.isPrimary) ??
      accounts[0]);
  if (!from) {
    const own = accounts.map(({ email }) => email).join(", ");
    throw new Refusal(`The user has no address ${account}. They have: ${own}.`);
  }
  const saved = await keepLocalDraft(undefined, from.id, content);
  if (!saved) throw new Refusal("Exo couldn't save it.");
  written.set(saved.id, fingerprint(saved));
  tellUser(saved.id, null);
  return {
    note: `It is in Exo, for the user to check and send. Its id is ${saved.id}: write_email changes it, and show_in_exo opens it.`,
  };
}
