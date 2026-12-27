import type { LocalDraft } from "../../shared/types";
import { draftBodyToHtml } from "../../shared/draft-utils";
import { useAppStore } from "../store";

/** Check if bodyHtml already contains rich formatting tags (from TipTap or draftBodyToHtml).
 *  If so, use it directly instead of re-converting from bodyText. */
function hasRichFormatting(html: string): boolean {
  return /<(p|div|br|strong|em|ol|ul|li)\b/i.test(html);
}

export function openLocalDraft(draft: LocalDraft): void {
  const { setSelectedDraftId, setSelectedEmailId, setSelectedThreadId, openCompose, setViewMode } =
    useAppStore.getState();
  const restoredDraft = {
    bodyHtml: hasRichFormatting(draft.bodyHtml)
      ? draft.bodyHtml
      : draftBodyToHtml(draft.bodyText || draft.bodyHtml),
    bodyText: draft.bodyText ?? "",
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    attachments: draft.attachments,
    localDraftId: draft.id,
  };

  // Forward drafts belong inline in their thread
  if (draft.isForward && draft.inReplyTo) {
    setSelectedDraftId(null);
    setSelectedEmailId(draft.inReplyTo);
    setSelectedThreadId(draft.threadId ?? null);
    openCompose("forward", draft.inReplyTo, restoredDraft);
  } else {
    setSelectedDraftId(draft.id);
    setSelectedEmailId(null);
    setSelectedThreadId(null);
    openCompose("new", undefined, restoredDraft);
  }
  setViewMode("full");
}
