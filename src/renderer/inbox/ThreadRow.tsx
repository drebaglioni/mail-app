import { memo, type MouseEvent, type ReactNode } from "react";
import { useAppStore, type EmailThread } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { findCode, findTotal, isReceipt } from "./facts";
import { wantsOf } from "./inbox-model";
import type { KeyLabel } from "./key-email";
import { nameInList } from "./open-thread";
import { usePage } from "./page";
import { shortDate } from "./short-date";

/** One line of the list. Asks the store itself, so J and K redraw only two of them. */
export const ThreadRow = memo(function ThreadRow({
  thread,
  needsYou = false,
  isQuiet = false,
  label,
  text,
  onClick,
}: {
  thread: EmailThread;
  /** Says what they want instead of the subject. */
  needsYou?: boolean;
  /** Set back a little, because nobody is waiting on it. */
  isQuiet?: boolean;
  label?: KeyLabel;
  /** Instead of what it would say, such as where a search found its words. */
  text?: ReactNode;
  onClick: (thread: EmailThread, event: MouseEvent) => void;
}) {
  const { threadId } = thread;
  const hasOtherPage = usePage((s) => s.page !== null);
  const current = useAppStore((s) => {
    if (s.selectedThreadId !== threadId) return undefined;
    const isCovered =
      hasOtherPage || s.selectedThreadIds.size > 0 || s.composeState?.mode === "new";
    // While the page shows something else, this is only the place to go back to
    return isCovered ? "step" : "true";
  });
  const isChecked = useAppStore((s) => s.selectedThreadIds.has(threadId));
  const code = findCode(thread.latestReceivedEmail);
  const total = isReceipt(thread) ? findTotal(thread.latestReceivedEmail) : null;

  return (
    <button
      className="inbox-row"
      data-thread-id={threadId}
      data-tone={label?.tone}
      data-unread={thread.isUnread}
      data-quiet={isQuiet}
      data-checked={isChecked}
      aria-current={current}
      onClick={(event) => onClick(thread, event)}
    >
      <b>{nameInList(thread.displaySender)}</b>
      <span>
        {text ??
          (code ? `Code ${code}` : needsYou ? wantsOf(thread) : decodeHtmlEntities(thread.subject))}
      </span>
      {total && <data value={total}>{total}</data>}
      <time>{label?.text ?? shortDate(thread.latestReceivedDate)}</time>
    </button>
  );
});
