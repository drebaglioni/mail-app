import { selectSplitFilteredThreads, useAppStore } from "../store";
import {
  batchArchive,
  batchMarkUnread,
  batchToggleStar,
  batchTrash,
} from "../hooks/useBatchActions";
import { SnoozeButton } from "./SnoozeList";

/** What to do with the checked emails. Lies over the open email's own actions. */
export function SelectionBar() {
  const count = useAppStore((s) => s.selectedThreadIds.size);
  if (count === 0) return null;

  const { selectAllThreads, clearSelectedThreads } = useAppStore.getState();
  const selectAll = () =>
    selectAllThreads(
      selectSplitFilteredThreads(useAppStore.getState()).threads.map((thread) => thread.threadId),
    );

  return (
    <div className="inbox-acts inbox-over" role="toolbar" aria-label="Selected emails">
      <b>{count} selected</b>
      <button onClick={batchArchive}>
        Archive <kbd>E</kbd>
      </button>
      <SnoozeButton />
      <button onClick={batchMarkUnread}>
        Unread <kbd>U</kbd>
      </button>
      <button onClick={batchToggleStar}>
        Star <kbd>S</kbd>
      </button>
      <button onClick={batchTrash}>
        Delete <kbd>#</kbd>
      </button>
      <button onClick={selectAll}>All</button>
      <button onClick={clearSelectedThreads}>None</button>
    </div>
  );
}
