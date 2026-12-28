import { useEffect } from "react";
import { useAppStore } from "../store";
import { isInputFocused } from "../hooks/useKeyboardShortcuts";
import { useNotice } from "./notice";

export function NoticeToast() {
  const { notice, undoNotice, settleNotice } = useNotice();

  useEffect(() => {
    if (!notice?.undo) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "z" || !(e.metaKey || e.ctrlKey) || e.shiftKey || isInputFocused()) return;
      // Undo the most recent thing, which may be a send or an archive instead
      const { undoSendQueue, undoActionQueue } = useAppStore.getState();
      const newer = [...undoSendQueue, ...undoActionQueue].some(
        (item) => item.scheduledAt > notice.shownAt,
      );
      if (newer) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      undoNotice();
    };
    // Capture, so this runs before the other undo listeners
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [notice, undoNotice]);

  if (!notice) return null;
  const { extra } = notice;

  return (
    <div className="exo-toast" role="status" data-testid="inbox-notice">
      <span>{notice.text}</span>
      {extra && (
        <button
          onClick={() => {
            settleNotice();
            extra.run();
          }}
        >
          {extra.label}
        </button>
      )}
      {notice.undo && <button onClick={undoNotice}>Undo</button>}
    </div>
  );
}
