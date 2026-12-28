import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import DOMPurify from "dompurify";
import { draftBodyToHtml } from "../../shared/draft-utils";
import type {
  AttachmentMeta,
  ComposeAttachmentItem,
  IpcResponse,
  ReplyInfo,
} from "../../shared/types";
import { useAppStore, type ComposeState, type RestoredDraft } from "../store";
import { ComposeEditor } from "../components/ComposeEditor";
import { useBeforeClosing } from "../hooks/useBeforeClosing";
import { useComposeForm } from "../hooks/useComposeForm";
import { isInputFocused } from "../hooks/useKeyboardShortcuts";
import { useNotice } from "./notice";
import { AddressFields } from "./AddressFields";
import { Dock } from "./Dock";
import { FilesToSend } from "./Files";
import { namePeople, type ReplyMode } from "./open-thread";
import { rememberRequest } from "./remember-request";
import { RewriteMenu } from "./RewriteMenu";
import { SendLaterMenu } from "./SendLaterMenu";
import { focusText } from "./text-cursor";
import { useSeenAll } from "./use-seen-all";

export type SentReply = {
  id: string;
  threadId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  snippet: string;
  attachments?: AttachmentMeta[];
};

export type WrittenReply = {
  bodyHtml: string;
  bodyText: string;
  to: string[];
  cc: string[];
  bcc: string[];
  attachments: ComposeAttachmentItem[];
};

export const answerWithTime = (time: string) => `${time} works for me.`;
const inOneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const orNothing = <T,>(list: T[]) => (list.length > 0 ? list : undefined);

/** Whether something other than the reply should get the keys right now. */
function isCovered(): boolean {
  const state = useAppStore.getState();
  return (
    document.querySelector('[aria-modal="true"]') !== null ||
    state.showSettings ||
    state.showSnoozeMenu ||
    state.showMoveMenu ||
    state.isSearchOpen ||
    state.isCommandPaletteOpen ||
    state.isAgentPaletteOpen ||
    state.selectedThreadIds.size > 0
  );
}

/**
 * The reply under the open email, and the line of actions at the bottom of the
 * page. A drafted reply reads as plain text until it is clicked into, so that
 * going through the inbox doesn't have to start a text editor for every email.
 */
export function Reply({
  info,
  mode,
  emailId,
  accountId,
  accountEmail,
  draft,
  request,
  nameMap,
  timeRef,
  onWrite,
  onSent,
  onKeep,
  onClose,
  onDiscard,
  children,
}: {
  info: ReplyInfo;
  mode: ReplyMode;
  emailId: string;
  accountId: string;
  accountEmail: string;
  draft: RestoredDraft | null;
  /** The user's last request to write. A new one puts the cursor in the text. */
  request: ComposeState;
  /** Names of the people in the conversation, by address. */
  nameMap: Map<string, string>;
  /** Gets a function that makes it an answer with one of the times in the email. */
  timeRef: Ref<(time: string) => void>;
  /** Runs as soon as the user can type in it, and when it takes more room. */
  onWrite: () => void;
  onSent: (sent: SentReply) => void;
  /** Runs when it is left behind with changes in it. */
  onKeep: (written: WrittenReply) => void;
  onClose: () => void;
  onDiscard: () => void;
  /** What else can be done with the email. */
  children: ReactNode;
}) {
  const isForward = mode === "forward";
  const form = useComposeForm({
    accountId,
    initialTo: draft?.to ?? (isForward ? [] : info.to),
    initialCc: draft?.cc ?? info.cc,
    initialBcc: draft?.bcc ?? [],
    initialBodyHtml: draft?.bodyHtml ?? "",
    initialBodyText: draft?.bodyText ?? "",
    initialAttachments: draft?.attachments,
    replyInfo: info,
    isForward,
    composeMode: mode,
    replyToEmailId: emailId,
  });
  const names = useMemo(() => new Map([...nameMap, ...form.nameMap]), [nameMap, form.nameMap]);
  const withNames = (addresses: string[]) =>
    addresses.map((address) => {
      const name = names.get(address.toLowerCase());
      return name ? `${name} <${address}>` : address;
    });

  const [isWriting, setIsWriting] = useState(request !== null);
  const [caretAt, setCaretAt] = useState<{ left: number; top: number }>();
  const [fields, setFields] = useState<"none" | "to" | "all">(isForward ? "to" : "none");
  const [isRewriting, setIsRewriting] = useState(false);
  // What the editor starts from. It keeps its own text after that.
  const [editorHtml, setEditorHtml] = useState(draft?.bodyHtml ?? "");
  const pageRef = useRef<HTMLDivElement>(null);
  const { endRef, hasSeenAll, showMore } = useSeenAll(pageRef, draft !== null && request === null);

  // Kept when the user is done with it, but only if they changed something in it
  const isFinished = useRef(false);
  const { attachments } = form.getFormState();
  const hasOwnFile = attachments.some(({ path }) => path !== undefined);
  const isBlank = !form.bodyText.trim() && !hasOwnFile;
  const content = [inOneLine(form.bodyText), ...attachments.map(({ id }) => id)].join("|");
  const kept = useRef(draft?.isUnsaved ? undefined : content);
  // Can't be told from the addresses, because the form takes the user's own out of Cc
  const hasNewPeople = useRef(false);
  const keep = () => {
    const isSame = content === kept.current && !hasNewPeople.current;
    if (isFinished.current || isBlank || isSame) return;
    kept.current = content;
    hasNewPeople.current = false;
    onKeep({
      bodyHtml: form.bodyHtml,
      bodyText: form.bodyText,
      to: withNames(form.to),
      cc: withNames(form.cc),
      bcc: withNames(form.bcc),
      attachments,
    });
  };
  const leaving = useRef(keep);
  leaving.current = keep;
  useEffect(() => () => leaving.current(), []);
  useBeforeClosing(() => {
    // Otherwise it is on its way
    if (!form.isSending) keep();
  });

  const finish = (then: () => void) => {
    isFinished.current = true;
    then();
  };

  const startWriting = (at?: { left: number; top: number }) => {
    setEditorHtml(form.bodyHtml);
    setCaretAt(at ?? { left: 0, top: Number.MAX_SAFE_INTEGER });
    setIsWriting(true);
  };
  const lastRequest = useRef(request);
  useEffect(() => {
    if (request && request !== lastRequest.current) startWriting();
    lastRequest.current = request;
  }, [request]);
  // Also when the address fields open, because they take room from the email
  useEffect(() => {
    if (isWriting) onWrite();
  }, [isWriting, fields]);

  // From a reply to one person to a reply to everyone, or back
  const lastMode = useRef(mode);
  useEffect(() => {
    if (mode === lastMode.current) return;
    lastMode.current = mode;
    form.setTo(info.to);
    form.setCc(info.cc);
  }, [mode]);

  const stopWriting = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (isBlank) {
      finish(draft ? onDiscard : onClose);
      return;
    }
    // Now, so that an agent can tell this from a reply it may replace
    keep();
    setIsWriting(false);
  };

  const replaceText = (html: string, text: string) => {
    setEditorHtml(html);
    form.handleEditorChange(html, text);
  };

  const rewrite = async (request: string, isOneTime = false) => {
    if (isRewriting || !form.bodyText.trim()) return;
    setIsRewriting(true);
    form.setError(null);
    const before = { html: form.bodyHtml, text: form.bodyText };
    try {
      const result: IpcResponse<string> = await window.api.drafts.refine(
        emailId,
        form.bodyText,
        request,
      );
      if (!result.success) {
        form.setError(result.error);
        return;
      }
      replaceText(draftBodyToHtml(result.data), result.data);
      useNotice.getState().showNotice({
        text: "Rewritten",
        undo: () => replaceText(before.html, before.text),
        extra: isOneTime
          ? undefined
          : {
              label: "Always do this",
              run: () =>
                void rememberRequest({ request, sender: form.to[0] ?? "", accountId, emailId }),
            },
      });
    } catch (error) {
      form.setError(error instanceof Error ? error.message : "Couldn’t rewrite");
    } finally {
      setIsRewriting(false);
    }
  };

  useImperativeHandle(timeRef, () => (time) => {
    if (form.bodyText.trim()) {
      void rewrite(`Say that ${time} works, and no other time.`, true);
    } else {
      const text = answerWithTime(time);
      replaceText(draftBodyToHtml(text), text);
    }
  });

  const canSend = form.canSend && (isForward || !isBlank);
  const send = useCallback(async () => {
    // Mid-rewrite, the text on screen is about to be replaced
    if (!canSend || form.isSending || isRewriting) return;
    const sendOptions = form.buildSendOptions();
    const { undoSendDelaySeconds, addUndoSend, sendAndArchive } = useAppStore.getState();
    const isArchiving = sendAndArchive && !isForward;
    const sent = {
      to: form.to,
      cc: orNothing(form.cc),
      bcc: orNothing(form.bcc),
      subject: info.subject,
      body: sendOptions.bodyHtml,
      snippet: form.bodyText.substring(0, 150),
      attachments: orNothing(
        form.composeAttachments.map(({ id, filename, mimeType, size }) => ({
          id,
          filename,
          mimeType,
          size,
        })),
      ),
    };

    if (undoSendDelaySeconds > 0) {
      const optimisticId = `pending-${Date.now()}`;
      addUndoSend({
        id: crypto.randomUUID(),
        sendOptions,
        recipients: form.to.join(", "),
        scheduledAt: Date.now(),
        delayMs: undoSendDelaySeconds * 1000,
        archiveThreadId: isArchiving ? info.threadId : undefined,
        composeContext: {
          mode,
          replyToEmailId: emailId,
          threadId: info.threadId,
          bodyHtml: form.bodyHtml,
          bodyText: form.bodyText,
          to: form.to,
          cc: orNothing(form.cc),
          bcc: orNothing(form.bcc),
          subject: info.subject,
          attachments: form.composeAttachments,
          optimisticEmailId: optimisticId,
        },
      });
      isFinished.current = true;
      onSent({ ...sent, id: optimisticId, threadId: info.threadId });
      return;
    }

    const response = await form.send();
    if (!response || response === "undo-queued" || !response.success) return;
    isFinished.current = true;
    if (response.data) onSent({ ...sent, id: response.data.id, threadId: info.threadId });
    if (!isArchiving || !info.threadId) return;
    // Also when it waits in the outbox, where nothing else would take it off screen
    const { emails, removeEmails } = useAppStore.getState();
    removeEmails(emails.filter((e) => e.threadId === info.threadId).map((e) => e.id));
    window.api.emails
      .archiveThread(info.threadId, accountId)
      .catch((error: unknown) => console.error("Couldn’t archive after sending", error));
  }, [form, canSend, isRewriting, isForward, info, mode, emailId, accountId, onSent]);

  const sendOrShow = useRef(() => {});
  sendOrShow.current = () => (hasSeenAll ? void send() : showMore());
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      const isHere = pageRef.current?.contains(document.activeElement) ?? false;
      if (!isHere && (isInputFocused() || isCovered())) return;
      e.preventDefault();
      e.stopPropagation();
      sendOrShow.current();
    };
    // Capture, so the editor doesn't start a new line first
    window.addEventListener("keydown", handleKey, { capture: true });
    return () => window.removeEventListener("keydown", handleKey, { capture: true });
  }, []);

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    // The text and a list of addresses take it themselves
    if (!e.defaultPrevented) stopWriting();
  };

  const handleTextClick = (e: ReactMouseEvent) => {
    // Selecting some of it, to copy, isn't the same as wanting to change it
    if (window.getSelection()?.isCollapsed !== false) {
      startWriting({ left: e.clientX, top: e.clientY });
    }
  };

  const placeholder = isForward ? "Add a note" : "Write a reply";
  const recipients = namePeople([...form.to, ...form.cc, ...form.bcc], names);
  const isBusy = form.isSending || form.isScheduling;

  return (
    <>
      <div ref={pageRef} className="inbox-answer" onKeyDown={handleKeyDown}>
        {fields !== "none" && (
          <AddressFields
            form={form}
            names={names}
            accountId={accountId}
            accountEmail={accountEmail}
            onEdit={() => {
              hasNewPeople.current = true;
            }}
            showsAll={fields === "all"}
            onShowAll={() => setFields("all")}
            startsInTo={isForward && form.to.length === 0}
          />
        )}
        <section className="inbox-section" data-testid="inline-compose" aria-busy={isRewriting}>
          <button
            className="inbox-label"
            onClick={() => setFields(fields === "all" ? "none" : "all")}
            aria-expanded={fields === "all"}
            title="Edit recipients"
            data-testid="inline-reply-summary"
          >
            <b>{isForward ? "Forward" : "Draft"}</b>
            {recipients && <span>to {recipients}</span>}
          </button>
          <div className="inbox-writing">
            {isWriting ? (
              <ComposeEditor
                initialContent={editorHtml}
                onChange={form.handleEditorChange}
                placeholder={placeholder}
                autoFocus={caretAt === undefined && !(isForward && form.to.length === 0)}
                caretAt={caretAt}
                onAddToCc={form.handleMentionAddToCc}
                recipientEmail={form.to[0]}
                onEscape={stopWriting}
              />
            ) : (
              <div
                className="inbox-draft"
                role="textbox"
                tabIndex={0}
                aria-multiline="true"
                aria-label="Your reply"
                onClick={handleTextClick}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
                  e.preventDefault();
                  e.stopPropagation();
                  startWriting();
                }}
                data-placeholder={placeholder}
                dangerouslySetInnerHTML={{
                  __html: form.bodyText.trim() ? DOMPurify.sanitize(form.bodyHtml) : "",
                }}
              />
            )}
            <FilesToSend
              files={form.composeAttachments}
              onRemove={(id) => {
                form.handleRemoveAttachment(id);
                focusText(pageRef.current);
              }}
            />
            {form.loadingForwardAttachments && <p role="status">Adding files</p>}
          </div>
        </section>
        <div ref={endRef} />
      </div>
      {form.error && (
        <p className="inbox-error" role="alert">
          {form.error}
        </p>
      )}
      <Dock onKeyDown={isWriting ? handleKeyDown : undefined}>
        {hasSeenAll ? (
          <button
            className="inbox-primary"
            onClick={() => void send()}
            disabled={isBusy || isRewriting || !canSend}
            title="Send (⌘↵)"
            data-testid="inline-compose-send"
          >
            {form.isSending ? "Sending" : "Send"}
          </button>
        ) : (
          <button className="inbox-primary" onClick={showMore} data-testid="inline-compose-send">
            Show all
          </button>
        )}
        <RewriteMenu
          isRewriting={isRewriting}
          isDisabled={!form.bodyText.trim()}
          onRewrite={(request) => void rewrite(request)}
        />
        {isWriting ? (
          <>
            <SendLaterMenu
              isDisabled={isBusy || !canSend}
              onChoose={(at) => {
                void form.scheduleSend(at).then((isScheduled) => {
                  if (isScheduled) finish(onDiscard);
                });
              }}
            />
            <button onClick={() => void form.handlePickFiles()}>Attach</button>
            <button onClick={() => finish(onDiscard)}>Discard</button>
          </>
        ) : (
          children
        )}
      </Dock>
    </>
  );
}
