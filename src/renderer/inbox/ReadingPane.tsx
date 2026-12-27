import type { ReactNode, RefObject } from "react";
import { selectInbox, useAppStore, type EmailThread } from "../store";
import { setNeedsYou } from "./actions";
import { threadNeedsYou } from "./inbox-model";
import { MenuItem, WordMenu } from "./Menu";
import { MoveMenu } from "./MoveMenu";
import { SnoozeButton } from "./SnoozeList";

export type ReadingAction = { label: string; shortcut?: string; run: () => void; danger?: boolean };

/** The open email in the new look. EmailDetail decides what happens; this only draws it. */
export function ReadingPane({
  subject,
  thread,
  notes,
  scrollRef,
  messages,
  earlierCount,
  onShowEarlier,
  reply,
  moreActions,
  onArchive,
  onReply,
  onForward,
}: {
  subject: string;
  /** Missing while showing something outside the inbox, like a search result. */
  thread: EmailThread | undefined;
  /** Short facts under the subject, such as when a snoozed email comes back. */
  notes?: ReactNode;
  scrollRef: RefObject<HTMLDivElement>;
  messages: ReactNode;
  /** Messages left out of `messages` until asked for. */
  earlierCount: number;
  onShowEarlier: () => void;
  /** The reply being written, if any. It brings its own row of buttons. */
  reply?: ReactNode;
  moreActions: ReadingAction[];
  onArchive: () => void;
  onReply: () => void;
  onForward: () => void;
}) {
  const showMoveMenu = useAppStore((s) => s.showMoveMenu);
  const { setShowMoveMenu } = useAppStore.getState();
  const tone = useAppStore((s) =>
    thread ? selectInbox(s).keyEmails.get(thread.threadId)?.tone : undefined,
  );
  const needsYou = thread !== undefined && threadNeedsYou(thread);

  return (
    <section className="inbox-pane" data-tone={tone} aria-label="Open email">
      <div className="inbox-acts">
        <button onClick={onArchive}>
          Archive <kbd>E</kbd>
        </button>
        <SnoozeButton />
        {thread && (
          <>
            <div className="inbox-more">
              <button
                // Keeps the open menu's blur from closing it before this click toggles it
                onMouseDown={(e) => showMoveMenu && e.preventDefault()}
                onClick={() => setShowMoveMenu(!showMoveMenu)}
                aria-haspopup="menu"
                aria-expanded={showMoveMenu}
              >
                Move <kbd>V</kbd>
              </button>
              {showMoveMenu && <MoveMenu thread={thread} />}
            </div>
            <button onClick={() => setNeedsYou(thread, !needsYou)}>
              {needsYou ? "Not for me" : "Needs me"} <kbd>I</kbd>
            </button>
          </>
        )}
        <WordMenu word="More" label="More actions">
          {moreActions.map(({ label, shortcut, run, danger }) => (
            <MenuItem key={label} hint={shortcut} onClick={run} isDanger={danger}>
              {label}
            </MenuItem>
          ))}
        </WordMenu>
      </div>

      <div ref={scrollRef} className="inbox-read" data-testid="reading-scroll">
        <h1>{subject}</h1>
        {notes}
        {earlierCount > 0 && (
          <button className="inbox-earlier" onClick={onShowEarlier}>
            {earlierCount} earlier messages
          </button>
        )}
        {messages}
        {reply ?? (
          <footer className="inbox-send">
            <button className={needsYou ? "inbox-primary" : undefined} onClick={onReply}>
              Reply <kbd>R</kbd>
            </button>
            <button onClick={onForward}>
              Forward <kbd>F</kbd>
            </button>
          </footer>
        )}
      </div>
    </section>
  );
}
