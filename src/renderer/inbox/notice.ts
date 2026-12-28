import { create } from "zustand";

const NOTICE_MS = 6000;

export type Notice = {
  text: string;
  /** Left out if there is nothing to take back. */
  undo?: () => void;
  /** Runs once the user can no longer undo. */
  commit?: () => void;
  extra?: { label: string; run: () => void };
  /** Stays until the user is back in Exo, for what they didn't do themselves. */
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
    timer = setTimeout(get().settleNotice, NOTICE_MS);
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
