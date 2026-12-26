import { useState, type ReactNode, type RefObject } from "react";
import {
  Archive,
  ChevronLeft,
  Clock,
  FolderInput,
  MoreHorizontal,
  UserCheck,
  UserMinus,
} from "lucide-react";
import { HEURISTIC_ANALYSIS_REASON } from "../../shared/types";
import { selectInbox, useAppStore, type EmailThread } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { setNeedsYou } from "./actions";
import { threadNeedsYou } from "./inbox-model";
import { MoveMenu } from "./MoveMenu";
import { Seal, shortDate } from "./sender";

export type ReadingAction = { label: string; shortcut?: string; run: () => void; danger?: boolean };

/** The open email in the new look. EmailDetail decides what happens; this only draws it. */
export function ReadingPane({
  subject,
  from,
  date,
  thread,
  status,
  scrollRef,
  messages,
  earlierCount,
  onShowEarlier,
  extras,
  dock,
  moreActions,
  onArchive,
  onBack,
  onReply,
  onForward,
}: {
  subject: string;
  from: string;
  date: string;
  /** Missing while showing something outside the inbox, like a search result. */
  thread: EmailThread | undefined;
  status?: string;
  scrollRef: RefObject<HTMLDivElement>;
  messages: ReactNode;
  /** Messages left out of `messages` until asked for. */
  earlierCount: number;
  onShowEarlier: () => void;
  extras?: ReactNode;
  /** The reply being written, if any. */
  dock?: ReactNode;
  moreActions: ReadingAction[];
  onArchive: () => void;
  onBack?: () => void;
  onReply: () => void;
  onForward: () => void;
}) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const showMoveMenu = useAppStore((s) => s.showMoveMenu);
  const { setShowMoveMenu, setShowSnoozeMenu } = useAppStore.getState();
  const keyLabel = useAppStore((s) =>
    thread ? selectInbox(s).keyEmails.get(thread.threadId) : undefined,
  );
  const sender = getSenderIdentity({ from });
  const needsYou = thread !== undefined && threadNeedsYou(thread);
  const reason = thread?.analysis?.reason;

  return (
    <section className="inbox-pane" data-tone={keyLabel?.tone} aria-label="Open email">
      <div className="inbox-actions">
        {onBack && (
          <button onClick={onBack}>
            <ChevronLeft size={18} /> Back
          </button>
        )}
        <button onClick={onArchive} title="Archive (E)">
          <Archive size={18} /> Archive
        </button>
        <button onClick={() => setShowSnoozeMenu(true)} title="Snooze (H)">
          <Clock size={18} /> Snooze
        </button>
        {thread && (
          <>
            <div className="inbox-more">
              <button
                // Keeps the open menu's blur from closing it before this click toggles it
                onMouseDown={(e) => showMoveMenu && e.preventDefault()}
                onClick={() => setShowMoveMenu(!showMoveMenu)}
                aria-expanded={showMoveMenu}
                title="Move to a tab (V)"
              >
                <FolderInput size={18} /> Move
              </button>
              {showMoveMenu && <MoveMenu thread={thread} />}
            </div>
            <button
              className="inbox-correct"
              onClick={() => setNeedsYou(thread, !needsYou)}
              title={needsYou ? "Doesn’t need me (I)" : "Needs me (I)"}
            >
              {needsYou ? <UserMinus size={18} /> : <UserCheck size={18} />}
              {needsYou ? "Doesn’t need me" : "Needs me"}
            </button>
          </>
        )}
        <div className="inbox-more" onMouseLeave={() => setIsMoreOpen(false)}>
          <button
            onClick={() => setIsMoreOpen(!isMoreOpen)}
            aria-label="More actions"
            aria-expanded={isMoreOpen}
            title="More actions"
          >
            <MoreHorizontal size={18} />
          </button>
          {isMoreOpen && (
            <div className="inbox-menu" onClick={() => setIsMoreOpen(false)}>
              {moreActions.map(({ label, shortcut, run, danger }) => (
                <button key={label} onClick={run} data-danger={danger}>
                  {label}
                  {shortcut && <span>{shortcut}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="inbox-read" data-testid="reading-scroll">
        <header>
          <h1>{subject}</h1>
          <div className="inbox-from">
            <Seal from={from} />
            <p>
              <b>{sender.name}</b>
              {sender.name === sender.email ? "" : `${sender.email}, `}
              {shortDate(new Date(date).getTime())}
              {status && `. ${status}`}
            </p>
          </div>
          {needsYou && reason && reason !== HEURISTIC_ANALYSIS_REASON && (
            <p className="inbox-ask">
              <span>What they need from you</span>
              {reason}
            </p>
          )}
          {extras}
        </header>
        <div className="inbox-messages">
          {earlierCount > 0 && (
            <button className="inbox-earlier" onClick={onShowEarlier}>
              {earlierCount} earlier messages
            </button>
          )}
          {messages}
        </div>
      </div>

      <div className="inbox-dock">
        {dock ?? (
          <div className="inbox-dock-empty">
            <button onClick={onReply} title="Reply (Enter)">
              Write a reply
            </button>
            <button onClick={onForward} title="Forward (F)">
              Forward
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
