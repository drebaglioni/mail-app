import { useEffect, useRef, useState, useCallback } from "react";
import { useBeforeClosing } from "../hooks/useBeforeClosing";
import { useAppStore, type UndoSendItem } from "../store";

// Map of item ID → cancel function, so the parent (or keyboard shortcut) can
// trigger a clean undo on any queued item without race conditions.
const cancelHandlers = new Map<string, () => void>();

function UndoSendToastItem({ item }: { item: UndoSendItem }) {
  const removeUndoSend = useAppStore((s) => s.removeUndoSend);
  const sentText = useAppStore((s) => (s.inboxDesign === "new" ? "Sent" : "Message sent."));
  const [sendError, setSendError] = useState<string | null>(null);
  const sendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentRef = useRef(false);

  const archiveThread = useCallback(() => {
    if (!item.archiveThreadId) return;
    window.api.emails
      .archiveThread(item.archiveThreadId, item.sendOptions.accountId)
      .catch((err: unknown) => console.error("[Send & Archive] archive failed", err));
  }, [item]);

  const doSend = useCallback(async () => {
    if (sentRef.current) return;
    sentRef.current = true;

    try {
      const response = await window.api.compose.send({
        ...item.sendOptions,
        sentAt: item.scheduledAt,
      });
      if (!response.success) {
        setSendError(response.error);
        sentRef.current = false;
        return;
      }

      // Replace the optimistic "pending-*" email with the real Gmail ID so
      // background sync won't add a duplicate when it discovers the same message.
      // Done as a single atomic setState to prevent intermediate states where the
      // email is removed but not yet re-added (which would unmount any inline
      // reply editor attached to it).
      const ctx = item.composeContext;
      if (ctx?.optimisticEmailId && response.data?.id && !response.data.queued) {
        const state = useAppStore.getState();
        const optimistic = state.emails.find((e) => e.id === ctx.optimisticEmailId);
        if (optimistic) {
          useAppStore.setState((s) => ({
            emails: [
              ...s.emails.filter((e) => e.id !== ctx.optimisticEmailId),
              { ...optimistic, id: response.data!.id },
            ],
            // Update focusedThreadEmailId so subsequent Reply All clicks
            // don't target the now-removed optimistic email
            ...(s.focusedThreadEmailId === ctx.optimisticEmailId
              ? { focusedThreadEmailId: response.data!.id }
              : {}),
            // Update inlineReplyToEmailId so the InlineReply component doesn't
            // unmount when the optimistic email it's targeting gets replaced
            ...(s.inlineReplyToEmailId === ctx.optimisticEmailId
              ? { inlineReplyToEmailId: response.data!.id }
              : {}),
          }));
        }
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send");
      sentRef.current = false;
      return;
    }
    if (item.archiveThreadId) {
      // Optimistically remove the thread from the local store. The IPC handler
      // only broadcasts sync:emails-removed in the online-success path, so we
      // can't rely on it for demo mode, offline mode, or the queued path.
      // Use removeEmailsAndAdvance (not removeEmails) when the archived thread
      // is currently selected — otherwise split view keeps the now-stale
      // selection and shows a blank detail pane.
      const archiveThreadId = item.archiveThreadId;
      const accountId = item.sendOptions.accountId;
      const state = useAppStore.getState();
      const threadEmailIds = state.emails
        .filter((e) => e.threadId === archiveThreadId && e.accountId === accountId)
        .map((e) => e.id);
      if (threadEmailIds.length > 0) {
        if (state.selectedThreadId === archiveThreadId) {
          state.removeEmailsAndAdvance(threadEmailIds, null, null);
        } else {
          state.removeEmails(threadEmailIds);
        }
      }
      archiveThread();
    }
    cancelHandlers.delete(item.id);
    removeUndoSend(item.id);
  }, [item, removeUndoSend, archiveThread]);

  useBeforeClosing(() => {
    void doSend();
    archiveThread();
  });

  const handleUndo = useCallback(() => {
    if (sendTimerRef.current) clearTimeout(sendTimerRef.current);
    sentRef.current = true; // prevent race
    cancelHandlers.delete(item.id);

    // Reopen compose with the draft content so the user can edit and re-send
    const ctx = item.composeContext;
    if (ctx) {
      const store = useAppStore.getState();
      // Remove the optimistic "sent" email from the store. On the error path
      // the send already ran (and failed), so focusedThreadEmailId /
      // inlineReplyToEmailId may point at the optimistic ID; null them in the
      // same setState as the removal to avoid a render that observes a
      // dangling reference, matching the doSend success path above.
      if (ctx.optimisticEmailId) {
        const optimisticId = ctx.optimisticEmailId;
        useAppStore.setState((s) => ({
          emails: s.emails.filter((e) => e.id !== optimisticId),
          ...(s.focusedThreadEmailId === optimisticId ? { focusedThreadEmailId: null } : {}),
          ...(s.inlineReplyToEmailId === optimisticId ? { inlineReplyToEmailId: null } : {}),
        }));
      }
      for (const { id, draft } of item.drafts ?? []) store.updateEmail(id, { draft });
      if (ctx.threadId) {
        store.setSelectedThreadId(ctx.threadId);
      }
      if (ctx.replyToEmailId) {
        store.setSelectedEmailId(ctx.replyToEmailId);
      }
      store.setViewMode("full");
      store.openCompose(ctx.mode, ctx.replyToEmailId, {
        bodyHtml: ctx.bodyHtml,
        bodyText: ctx.bodyText,
        to: ctx.to,
        cc: ctx.cc,
        bcc: ctx.bcc,
        subject: ctx.subject,
        attachments: ctx.attachments,
        isUnsaved: true,
      });
    }

    removeUndoSend(item.id);
  }, [item, removeUndoSend]);

  // Register cancel handler so parent / keyboard shortcut can trigger undo
  useEffect(() => {
    cancelHandlers.set(item.id, handleUndo);
    return () => {
      cancelHandlers.delete(item.id);
    };
  }, [item.id, handleUndo]);

  useEffect(() => {
    const endTime = item.scheduledAt + item.delayMs;
    const remaining = Math.max(0, endTime - Date.now());

    sendTimerRef.current = setTimeout(() => {
      doSend();
    }, remaining);

    return () => {
      if (sendTimerRef.current) clearTimeout(sendTimerRef.current);
    };
  }, [item, doSend]);

  return (
    <div className="exo-toast">
      <span className="text-sm">
        {sendError ? <span className="text-red-400">{sendError}</span> : sentText}
      </span>
      {!sentRef.current && !sendError && (
        <button
          onClick={handleUndo}
          title={navigator.platform.includes("Mac") ? "Cmd+Z" : "Ctrl+Z"}
        >
          Undo
        </button>
      )}
      {sendError && <button onClick={handleUndo}>Edit</button>}
    </div>
  );
}

export function UndoSendToast() {
  const undoSendQueue = useAppStore((s) => s.undoSendQueue);

  // Cmd+Z / Ctrl+Z undoes the most recent pending send
  useEffect(() => {
    if (undoSendQueue.length === 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        const queue = useAppStore.getState().undoSendQueue;
        if (queue.length === 0) return;

        const lastItem = queue[queue.length - 1];
        const cancel = cancelHandlers.get(lastItem.id);
        if (cancel) {
          e.preventDefault();
          e.stopImmediatePropagation();
          cancel();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undoSendQueue.length]);

  if (undoSendQueue.length === 0) return null;

  return (
    <>
      {undoSendQueue.map((item) => (
        <UndoSendToastItem key={item.id} item={item} />
      ))}
    </>
  );
}
