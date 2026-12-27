import {
  batchArchive,
  batchMarkUnread,
  batchToggleStar,
  batchTrash,
} from "../hooks/useBatchActions";
import { getSenderIdentity } from "../services/email-capsule";
import { selectSplitFilteredThreads, useAppStore } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { Dock } from "./Dock";
import { SnoozeButton } from "./SnoozeList";

/** The checked emails, and what can be done with all of them at once. */
export function Selected() {
  const ids = useAppStore((s) => s.selectedThreadIds);
  const { threads } = useAppStore(selectSplitFilteredThreads);
  const { selectAllThreads, clearSelectedThreads, toggleThreadSelected } = useAppStore.getState();

  return (
    <section className="inbox-page" aria-label="Selected emails">
      <h1>{ids.size} selected</h1>
      <div className="inbox-read">
        {threads
          .filter((thread) => ids.has(thread.threadId))
          .map((thread) => (
            <button
              key={thread.threadId}
              className="inbox-section inbox-folded"
              title="Unselect"
              onClick={() => toggleThreadSelected(thread.threadId)}
            >
              <b>{getSenderIdentity({ from: thread.displaySender }).name}</b>
              <span>{decodeHtmlEntities(thread.subject)}</span>
            </button>
          ))}
      </div>
      <Dock role="toolbar" aria-label="Selected emails">
        <button className="inbox-primary" onClick={batchArchive} title="Archive (E)">
          Archive
        </button>
        <SnoozeButton />
        <button onClick={batchMarkUnread} title="Mark unread (U)">
          Unread
        </button>
        <button onClick={batchToggleStar} title="Star (S)">
          Star
        </button>
        <button onClick={batchTrash} title="Delete (#)">
          Delete
        </button>
        <i />
        <button
          onClick={() => selectAllThreads(threads.map((thread) => thread.threadId))}
          title="Select all (⌘A)"
        >
          Select all
        </button>
        <button onClick={clearSelectedThreads} title="Cancel (Esc)">
          Cancel
        </button>
      </Dock>
    </section>
  );
}
