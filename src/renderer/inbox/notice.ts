import { create } from "zustand";

const NOTICE_MS = 6000;

export type Notice = {
  text: string;
  undo: () => void;
  /** Runs once the user can no longer undo. */
  commit?: () => void;
  extra?: { label: string; run: () => void };
};

type NoticeState = {
  notice: (Notice & { shownAt: number }) | null;
  showNotice: (notice: Notice) => void;
  undoNotice: () => void;
  settleNotice: () => void;
};

let timer: ReturnType<typeof setTimeout> | undefined;

/** The one message about what just happened, with a way to take it back. */
export const useNotice = create<NoticeState>((set, get) => ({
  notice: null,
  showNotice: (notice) => {
    get().settleNotice();
    set({ notice: { ...notice, shownAt: Date.now() } });
    timer = setTimeout(get().settleNotice, NOTICE_MS);
  },
  undoNotice: () => {
    clearTimeout(timer);
    const { notice } = get();
    set({ notice: null });
    notice?.undo();
  },
  settleNotice: () => {
    clearTimeout(timer);
    const { notice } = get();
    set({ notice: null });
    notice?.commit?.();
  },
}));
