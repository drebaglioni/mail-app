import { useEffect } from "react";
import { useAppStore } from "../store";

/** Says for eight seconds what Exo has just learned from something the user did. */
export function LearnedToast({
  learned,
  from,
  onClose,
}: {
  learned: {
    /** Seen often enough to do from now on. */
    promoted: Array<{ id: string; content: string }>;
    /** Seen, but too few times to act on yet. */
    draftMemoriesCreated: number;
    draftMemoryIds?: string[];
  };
  from: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, 8000);
    return () => clearTimeout(timer);
  }, [learned, onClose]);

  const { promoted, draftMemoriesCreated: noted, draftMemoryIds = [] } = learned;
  if (promoted.length === 0 && noted === 0) return null;

  const showIt = () => {
    const { setHighlightMemoryIds, setShowSettings } = useAppStore.getState();
    setHighlightMemoryIds([...promoted.map(({ id }) => id), ...draftMemoryIds]);
    onClose();
    setShowSettings(true, "memories");
  };

  return (
    <div className="exo-toast" role="status">
      {promoted.length > 0 ? (
        <span title={promoted.map(({ content }) => content).join("\n")}>
          From now on: {promoted[0].content}
          {promoted.length > 1 && ` (and ${promoted.length - 1} more)`}
        </span>
      ) : (
        <span>
          Noticed {noted === 1 ? "a pattern" : `${noted} patterns`} in {from}
        </span>
      )}
      <button onClick={showIt}>See it</button>
      <button onClick={onClose}>Dismiss</button>
    </div>
  );
}
