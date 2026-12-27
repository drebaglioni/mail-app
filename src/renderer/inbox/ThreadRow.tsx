import { memo, type MouseEvent } from "react";
import { HEURISTIC_ANALYSIS_REASON } from "../../shared/types";
import type { EmailThread } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import type { KeyLabel } from "./key-email";
import { shortDate } from "./short-date";

/** What the sender wants. Until Exo has worked it out, the closest thing there is. */
function wants({ analysis, latestReceivedEmail, subject }: EmailThread): string {
  if (analysis?.wants) return analysis.wants;
  if (analysis && analysis.reason !== HEURISTIC_ANALYSIS_REASON) return analysis.reason;
  return decodeHtmlEntities(latestReceivedEmail.snippet ?? subject);
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  needsYou,
  label,
  isCurrent,
  isChecked,
  onClick,
}: {
  thread: EmailThread;
  /** Says what they want instead of the subject. */
  needsYou?: boolean;
  label?: KeyLabel;
  isCurrent: boolean;
  /** Leave out where rows can't be selected together. */
  isChecked?: boolean;
  onClick: (thread: EmailThread, event: MouseEvent) => void;
}) {
  return (
    <button
      className="inbox-row"
      data-thread-id={thread.threadId}
      data-tone={label?.tone}
      data-checked={isChecked}
      data-strong={needsYou || thread.isUnread}
      aria-current={isCurrent}
      onClick={(event) => onClick(thread, event)}
    >
      {isChecked !== undefined && <i className="inbox-check" aria-hidden="true" />}
      <b>{getSenderIdentity({ from: thread.displaySender }).name}</b>
      {label ? <strong>{label.text}</strong> : <time>{shortDate(thread.latestReceivedDate)}</time>}
      <span className={label ? "exo-mark" : undefined}>
        {needsYou ? wants(thread) : decodeHtmlEntities(thread.subject)}
      </span>
    </button>
  );
});
