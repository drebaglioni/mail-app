import type { AgentAnswer, AgentInput } from "../../shared/agent-tools";
import type { DashboardEmail } from "../../shared/types";
import { isInputFocused } from "../hooks/useKeyboardShortcuts";
import { isWritingNewEmail, leaveSearch, leaveWriting, openFound } from "../inbox/actions";
import { nameOther, namePeople } from "../inbox/open-thread";
import { closePage } from "../inbox/page";
import { selectEveryThread, useAppStore, type EmailThread } from "../store";
import { openLocalDraft } from "../utils/open-local-draft";
import { offerToShow } from "./announce";
import { conversationOf } from "./read";
import { Refusal } from "./refusal";

/** Whether some text is open to write in. */
export const isWriting = () => isInputFocused() || document.querySelector(".ProseMirror") !== null;

/** The conversations of these ids, which all have to be in the inbox or snoozed from it. */
export function inInbox(ids: string[]): EmailThread[] {
  const byId = new Map<string, EmailThread>();
  for (const thread of selectEveryThread(useAppStore.getState())) {
    byId.set(thread.threadId, thread);
    for (const { id } of thread.emails) byId.set(id, thread);
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new Refusal(`Nothing was done, because these aren't in the inbox: ${missing.join(", ")}`);
  }
  return [...new Set(ids.flatMap((id) => byId.get(id) ?? []))];
}

/** Takes away whatever covers the open email. */
function clearTheWay(): void {
  useAppStore.setState({
    showSettings: false,
    showSnoozeMenu: false,
    showMoveMenu: false,
    isCommandPaletteOpen: false,
    isAgentPaletteOpen: false,
    selectedThreadIds: new Set(),
  });
  closePage();
}

export function openConversation(emails: DashboardEmail[]): void {
  clearTheWay();
  openFound(emails[emails.length - 1]);
  useAppStore.getState().setViewMode("full");
}

export const isNewEmailOpen = (id: string) =>
  useAppStore.getState().composeState?.restoredDraft?.localDraftId === id;

/** Opens an email that is yet to be sent. False if there is none with this id. */
export function openNewEmail(id: string): boolean {
  if (!isNewEmailOpen(id)) leaveWriting();
  const email = useAppStore.getState().localDrafts.find((draft) => draft.id === id);
  if (!email) return false;
  clearTheWay();
  if (!isNewEmailOpen(id)) openLocalDraft(email);
  return true;
}

/** Fails right away, and not once the user wants to see it, if there is no such email. */
async function prepare(ids: string[]): Promise<{ what: string; show: () => void }> {
  const { inboxDesign, localDrafts } = useAppStore.getState();
  const threads = ids.length > 1 ? inInbox(ids) : [];
  if (threads.length > 1) {
    if (inboxDesign === "classic") throw new Refusal("Exo can only show one at a time.");
    const select = () => {
      leaveWriting();
      leaveSearch();
      clearTheWay();
      useAppStore.getState().selectAllThreads(threads.map(({ threadId }) => threadId));
    };
    return { what: `${threads.length} emails`, show: select };
  }

  const [id] = ids;
  const newEmail = localDrafts.find((draft) => draft.id === id);
  if (newEmail) {
    return { what: `an email to ${namePeople(newEmail.to)}`, show: () => void openNewEmail(id) };
  }
  const emails = await conversationOf(id);
  return { what: `${nameOther(emails)}’s email`, show: () => openConversation(emails) };
}

export async function showInExo(
  { ids }: AgentInput<"show_in_exo">,
  agent: string,
): Promise<AgentAnswer> {
  // The old look doesn't keep a new email when something else opens
  if (useAppStore.getState().inboxDesign === "classic" && isWritingNewEmail()) {
    throw new Refusal("The user is writing in Exo now. Ask them to look when they are done.");
  }
  const { what, show } = await prepare(ids);
  // Nothing may change under the fingers of someone who is about to press a key
  if (document.hasFocus()) {
    offerToShow(agent, what, show);
    return { note: "The user is in Exo now, so it asks them first." };
  }
  show();
  // Without a name, because a sender's name is not Exo's own words
  return { note: "It is open in Exo's window now." };
}
