import type { DashboardEmail } from "../../shared/types";
import { selectOpenThread, useAppStore } from "../store";
import { setNeedsYou } from "./actions";
import { threadNeedsYou } from "./inbox-model";
import { MenuItem, WordMenu } from "./Menu";
import { MoveMenu } from "./MoveMenu";
import {
  archiveOpenThread,
  blockSender,
  deleteOpenThread,
  isStarred,
  markOpenThreadUnread,
  toggleStar,
  writeReply,
  type ReplyMode,
} from "./open-thread";
import { SnoozeButton } from "./SnoozeList";

/** What can be done with the open conversation, apart from answering it. */
export function ThreadActions({
  emails,
  sender,
  answering,
  canReplyToOne,
  unsubscribeUrl,
}: {
  emails: DashboardEmail[];
  /** Who wrote last. Missing if it was the user. */
  sender: { name: string; email: string } | undefined;
  /** What the button before these does, so that More has only what it doesn't. */
  answering: ReplyMode | undefined;
  /** Whether replying to everyone and to the sender are different things. */
  canReplyToOne: boolean;
  unsubscribeUrl: string | null;
}) {
  const thread = useAppStore(selectOpenThread);
  const showsMoveMenu = useAppStore((s) => s.showMoveMenu);
  const { setShowMoveMenu } = useAppStore.getState();
  const needsYou = thread !== undefined && threadNeedsYou(thread);
  const isReply = answering === "reply" || answering === "reply-all";

  return (
    <>
      <button onClick={archiveOpenThread} title="Archive (E)">
        Archive
      </button>
      {unsubscribeUrl && !needsYou && (
        <button onClick={() => window.open(unsubscribeUrl, "_blank")}>Unsubscribe</button>
      )}
      <SnoozeButton />
      {thread && (
        <div className="inbox-more">
          <button
            // Keeps the open menu's blur from closing it before this click toggles it
            onMouseDown={(e) => showsMoveMenu && e.preventDefault()}
            onClick={() => setShowMoveMenu(!showsMoveMenu)}
            aria-haspopup="menu"
            aria-expanded={showsMoveMenu}
            title="Move (V)"
          >
            Move
          </button>
          {showsMoveMenu && <MoveMenu thread={thread} />}
        </div>
      )}
      <WordMenu word="More" label="More">
        {!canReplyToOne && !isReply && (
          <MenuItem hint="R" onClick={() => writeReply("reply-all")}>
            Reply
          </MenuItem>
        )}
        {canReplyToOne && answering !== "reply-all" && (
          <MenuItem hint="R" onClick={() => writeReply("reply-all")}>
            Reply all
          </MenuItem>
        )}
        {canReplyToOne && sender && answering !== "reply" && (
          <MenuItem hint="⇧R" onClick={() => writeReply("reply")}>
            Reply to {sender.name}
          </MenuItem>
        )}
        {answering !== "forward" && (
          <MenuItem hint="F" onClick={() => writeReply("forward")}>
            Forward
          </MenuItem>
        )}
        <hr />
        {thread && (
          <MenuItem hint="I" onClick={() => setNeedsYou(thread, !needsYou)}>
            {needsYou ? "No reply needed" : "Needs reply"}
          </MenuItem>
        )}
        <MenuItem hint="U" onClick={markOpenThreadUnread}>
          Mark unread
        </MenuItem>
        <MenuItem hint="S" onClick={toggleStar}>
          {isStarred(emails) ? "Unstar" : "Star"}
        </MenuItem>
        <hr />
        {unsubscribeUrl && needsYou && (
          <MenuItem onClick={() => window.open(unsubscribeUrl, "_blank")}>Unsubscribe</MenuItem>
        )}
        {sender?.email.includes("@") && (
          <MenuItem onClick={() => blockSender(sender.email)}>Block {sender.name}</MenuItem>
        )}
        <MenuItem hint="#" onClick={deleteOpenThread}>
          Delete
        </MenuItem>
      </WordMenu>
    </>
  );
}
