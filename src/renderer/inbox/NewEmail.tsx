import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ComposeEditor } from "../components/ComposeEditor";
import { useBeforeClosing } from "../hooks/useBeforeClosing";
import { useComposeForm } from "../hooks/useComposeForm";
import { trackEvent } from "../services/posthog";
import { useAppStore, type RestoredDraft } from "../store";
import { CLOSE_COMPOSE_EVENT } from "./actions";
import { AddressFields } from "./AddressFields";
import { FilesToSend } from "./Files";
import { deleteLocalDraft, keepLocalDraft } from "./local-drafts";
import { SendLaterMenu } from "./SendLaterMenu";

const orNothing = <T,>(list: T[]) => (list.length > 0 ? list : undefined);
const isSame = (a: string[] | undefined, b: string[]) => (a ?? []).join() === b.join();

/** An email that isn't an answer to anything. Leaving it keeps it as a draft. */
export function NewEmail({
  accountId: firstAccountId,
  restored,
}: {
  accountId: string;
  restored: RestoredDraft | undefined;
}) {
  // With several accounts, From can switch to another one
  const [accountId, setAccountId] = useState(firstAccountId);
  const [showsAll, setShowsAll] = useState(false);
  const form = useComposeForm({
    accountId,
    initialTo: restored?.to ?? [],
    initialCc: restored?.cc ?? [],
    initialBcc: restored?.bcc ?? [],
    initialSubject: restored?.subject ?? "",
    initialBodyHtml: restored?.bodyHtml ?? "",
    initialBodyText: restored?.bodyText ?? "",
  });
  const pageRef = useRef<HTMLElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const draftId = restored?.localDraftId;

  // The AI can change this draft while it is open
  const stored = useAppStore((s) =>
    draftId ? s.localDrafts.find((draft) => draft.id === draftId) : undefined,
  );
  const lastChange = useRef(stored?.updatedAt);
  useEffect(() => {
    if (!stored || stored.updatedAt === lastChange.current) return;
    lastChange.current = stored.updatedAt;
    if (stored.subject !== form.subject) form.setSubject(stored.subject);
    if (!isSame(stored.to, form.to)) form.setTo(stored.to);
    if (!isSame(stored.cc, form.cc)) form.setCc(stored.cc ?? []);
    if (!isSame(stored.bcc, form.bcc)) form.setBcc(stored.bcc ?? []);
  }, [stored]);

  const close = () => useAppStore.getState().closeCompose();

  const keep = () => {
    const { to, cc, bcc, subject, bodyHtml, bodyText } = form.getFormState();
    close();
    if (to.length === 0 && !subject.trim() && !bodyText.trim()) return;
    void keepLocalDraft(draftId, accountId, {
      to,
      cc: orNothing(cc),
      bcc: orNothing(bcc),
      subject,
      bodyHtml,
      bodyText,
    });
  };

  const finish = () => {
    deleteLocalDraft(draftId);
    close();
    void window.api.sync.now(accountId);
  };

  const send = useCallback(async () => {
    if (!form.canSend || form.isSending) return;
    const hasAttachments = form.composeAttachments.length > 0;
    const result = await form.send();
    if (result !== "undo-queued" && !(result && result.success)) return;
    trackEvent("email_sent", { type: "new", has_attachments: hasAttachments });
    finish();
  }, [form, finish]);

  useBeforeClosing(() => {
    // Otherwise it is on its way
    if (!form.isSending) keep();
  });

  const latest = useRef({ send, keep });
  latest.current = { send, keep };
  useEffect(() => {
    const handleClose = () => latest.current.keep();
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      void latest.current.send();
    };
    window.addEventListener(CLOSE_COMPOSE_EVENT, handleClose);
    // Capture, so the editor doesn't start a new line first
    window.addEventListener("keydown", handleKey, { capture: true });
    return () => {
      window.removeEventListener(CLOSE_COMPOSE_EVENT, handleClose);
      window.removeEventListener("keydown", handleKey, { capture: true });
    };
  }, []);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    // A list of suggestions takes the first one, to close itself
    if (!e.defaultPrevented) keep();
  };

  const accountEmail = useAppStore((s) => s.accounts.find(({ id }) => id === accountId)?.email);
  const isBusy = form.isSending || form.isScheduling;
  const isEmpty = form.to.length === 0 && !form.subject.trim() && !form.bodyText.trim();

  return (
    <section ref={pageRef} className="inbox-page" aria-label="New email" onKeyDown={handleKeyDown}>
      <div className="inbox-read inbox-new">
        <AddressFields
          form={form}
          names={form.nameMap}
          accountId={accountId}
          accountEmail={accountEmail ?? ""}
          onAccountChange={setAccountId}
          showsAll={showsAll}
          onShowAll={() => setShowsAll(true)}
          startsInTo
          onTabFromLast={() => subjectRef.current?.focus()}
        />
        <label className="inbox-section">
          <span className="inbox-label">Subject</span>
          <input
            ref={subjectRef}
            className="inbox-subject"
            value={form.subject}
            onChange={(e) => form.setSubject(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key !== "Tab" || e.shiftKey) && e.key !== "Enter") return;
              if (e.metaKey || e.ctrlKey) return;
              e.preventDefault();
              pageRef.current?.querySelector<HTMLElement>(".ProseMirror")?.focus();
            }}
          />
        </label>
        <section className="inbox-section">
          <span className="inbox-label" />
          <div className="inbox-writing">
            <ComposeEditor
              initialContent={stored?.bodyHtml ?? restored?.bodyHtml ?? ""}
              onChange={form.handleEditorChange}
              placeholder="Write"
              onAddToCc={form.handleMentionAddToCc}
              recipientEmail={form.to[0]}
            />
            <FilesToSend files={form.composeAttachments} onRemove={form.handleRemoveAttachment} />
          </div>
        </section>
      </div>
      {form.error && (
        <p className="inbox-error" role="alert">
          {form.error}
        </p>
      )}
      <footer className="inbox-dock">
        <button
          className="inbox-primary"
          onClick={() => void send()}
          disabled={isBusy || !form.canSend}
          title="Send (⌘↵)"
          data-testid="new-email-send"
        >
          {form.isSending ? "Sending" : "Send"}
        </button>
        {form.canSend && (
          <SendLaterMenu
            isDisabled={isBusy}
            onChoose={(at) => {
              void form.scheduleSend(at).then((isScheduled) => {
                if (isScheduled) finish();
              });
            }}
          />
        )}
        <button onClick={() => void form.handlePickFiles()}>Attach</button>
        <button onClick={keep} title="Close and keep as a draft (Esc)">
          Close
        </button>
        {!isEmpty && (
          <button
            onClick={() => {
              deleteLocalDraft(draftId);
              close();
            }}
          >
            Discard
          </button>
        )}
      </footer>
    </section>
  );
}
