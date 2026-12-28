import { create } from "zustand";

const NOTICE_MS = 6000;
// Longer, because the user isn't looking out for it and may be in the middle of something
const UNEXPECTED_MS = 30_000;

export type Notice = {
  text: string;
  /** Left out if there is nothing to take back. */
  undo?: () => void;
  /** Runs once the user can no longer undo. */
  commit?: () => void;
  extra?: { label: string; run: () => void };
  /** Stays until the user is back in Exo, and longer. For what they didn't do themselves. */
  waitsForUser?: boolean;
};

type NoticeState = {
  notice: (Notice & { shownAt: number }) | null;
  showNotice: (notice: Notice) => void;
  undoNotice: () => void;
  settleNotice: () => void;
};

let timer: ReturnType<typeof setTimeout> | undefined;

/** The one message about what just happened, with a way to take it back. */
export const useNotice = create<NoticeState>((set, get) => {
  const startTimer = () => {
    const ms = get().notice?.waitsForUser ? UNEXPECTED_MS : NOTICE_MS;
    timer = setTimeout(get().settleNotice, ms);
  };
  const takeAway = () => {
    clearTimeout(timer);
    window.removeEventListener("focus", startTimer);
    const { notice } = get();
    set({ notice: null });
    return notice;
  };
  return {
    notice: null,
    showNotice: (notice) => {
      get().settleNotice();
      set({ notice: { ...notice, shownAt: Date.now() } });
      if (notice.waitsForUser && !document.hasFocus()) {
        window.addEventListener("focus", startTimer, { once: true });
      } else {
        startTimer();
      }
    },
    undoNotice: () => takeAway()?.undo?.(),
    settleNotice: () => takeAway()?.commit?.(),
  };
});
