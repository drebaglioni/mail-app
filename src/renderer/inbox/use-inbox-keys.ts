import { useEffect } from "react";
import { INBOX_TAB_ID } from "../../shared/types";
import {
  selectInbox,
  selectOpenThread,
  selectSplitFilteredThreads,
  selectThreadedEmails,
  useAppStore,
  type EmailThread,
} from "../store";
import {
  batchArchive,
  batchMarkUnread,
  batchToggleStar,
  batchTrash,
} from "../hooks/useBatchActions";
import {
  isInputFocused,
  openAndFocusFindBar,
  THREAD_NAV_EVENT,
} from "../hooks/useKeyboardShortcuts";
import { markNavigationActive } from "../hooks/useSyncBuffer";
import { selectSearchThreads } from "../utils/searchResults";
import {
  CLOSE_COMPOSE_EVENT,
  closeThread,
  isWritingNewEmail,
  leaveSearch,
  openTab,
  openThread,
  setNeedsYou,
} from "./actions";
import { threadNeedsYou } from "./inbox-model";
import {
  archiveOpenThread,
  deleteOpenThread,
  markOpenThreadUnread,
  toggleStar,
  writeReply,
} from "./open-thread";
import { closePage, openPage, usePage } from "./page";
import { isWritingHere } from "./text-cursor";

// How long "G" waits for the key that says where to go
const PREFIX_MS = 1000;

/** The rows on screen, in their order. */
function listedThreads(): EmailThread[] {
  const state = useAppStore.getState();
  return state.activeSearchQuery === null
    ? selectSplitFilteredThreads(state).threads
    : selectSearchThreads(state);
}

function openAt(threads: EmailThread[], index: number): void {
  const thread = threads.at(index);
  if (!thread) return;
  // Leaves the last clicked row or tab, or its focus ring would stay behind
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  openThread(thread);
}

function step(by: 1 | -1): void {
  // Holds back new mail for a moment, so the list doesn't move under the user
  markNavigationActive();
  const threads = listedThreads();
  const { selectedThreadId } = useAppStore.getState();
  const current = threads.findIndex((thread) => thread.threadId === selectedThreadId);
  openAt(threads, current === -1 ? 0 : Math.min(Math.max(current + by, 0), threads.length - 1));
}

/** Checks the next or previous row too, or unchecks one when going back. */
function extendSelection(by: 1 | -1): void {
  markNavigationActive();
  const { selectedThreadId, selectedThreadIds, setThreadsSelected } = useAppStore.getState();
  const threads = listedThreads();
  const current = threads.findIndex((thread) => thread.threadId === selectedThreadId);
  const next = current === -1 ? undefined : threads[current + by];
  if (!next) return;
  const checked = new Set([...selectedThreadIds, threads[current].threadId]);
  if (selectedThreadIds.has(next.threadId)) checked.delete(threads[current].threadId);
  checked.add(next.threadId);
  setThreadsSelected([...checked]);
  useAppStore.setState({
    selectedThreadId: next.threadId,
    selectedEmailId: next.latestEmail.id,
  });
}

function openNeighborTab(by: 1 | -1): void {
  const state = useAppStore.getState();
  const { currentSplitId } = state;
  const { tabs, activeTabId } = selectInbox(state);
  const ids = [
    INBOX_TAB_ID,
    ...tabs.map(({ split }) => split.id),
    ...(selectThreadedEmails(state).snoozedCount > 0 ? ["__snoozed__"] : []),
  ];
  const current = currentSplitId === "__snoozed__" ? currentSplitId : activeTabId;
  openTab(ids[(Math.max(ids.indexOf(current), 0) + by + ids.length) % ids.length]);
}

/** Closes whatever is on top. */
function goBack(): void {
  const state = useAppStore.getState();
  if (state.isAgentPaletteOpen) state.setAgentPaletteOpen(false);
  else if (state.isCommandPaletteOpen) state.closeCommandPalette();
  else if (state.showSettings) state.setShowSettings(false);
  else if (usePage.getState().page) closePage();
  else if (isWritingNewEmail()) window.dispatchEvent(new Event(CLOSE_COMPOSE_EVENT));
  else if (state.selectedThreadIds.size > 0) state.clearSelectedThreads();
  else if (state.isSearchOpen || state.activeSearchQuery !== null) leaveSearch();
  else closeThread();
}

/** The keys of the new look. What someone types into a field stays in that field. */
export function useInboxKeys(): void {
  useEffect(() => {
    let prefixedAt = -Infinity;

    /** Returns false if the key does nothing here, so that it keeps its usual effect. */
    const press = (e: KeyboardEvent): boolean => {
      const state = useAppStore.getState();
      const { selectedThreadId, selectedThreadIds, keyboardBindings } = state;
      const isGmail = keyboardBindings === "gmail";
      const isSearching = state.activeSearchQuery !== null;
      const areSeveral = selectedThreadIds.size > 0;
      const isOpen = selectedThreadId !== null;
      /** Acts on the checked emails if there are any, or else on the open one. */
      const act = (onSeveral: () => void, onOne: () => void) => {
        if (areSeveral) onSeveral();
        else if (isOpen) onOne();
        return areSeveral || isOpen;
      };
      const doIf = (isPossible: boolean, run: () => void) => {
        if (isPossible) run();
        return isPossible;
      };
      const isPrefixed = performance.now() - prefixedAt < PREFIX_MS;
      prefixedAt = -Infinity;

      if (isPrefixed) {
        if (e.key === "i") openTab(INBOX_TAB_ID);
        else if (e.key === "g") openAt(listedThreads(), 0);
        else if (e.key === "t" && isGmail) openTab("__sent__");
        else if (e.key === "s" && isGmail) openTab("__snoozed__");
        return true;
      }

      switch (e.key) {
        case "g":
          prefixedAt = performance.now();
          return true;
        case "G":
          openAt(listedThreads(), -1);
          return true;

        case "j":
          step(1);
          return true;
        case "k":
          step(-1);
          return true;
        case "J":
          return doIf(!isSearching, () => extendSelection(1));
        case "K":
          return doIf(!isSearching, () => extendSelection(-1));
        case "ArrowDown":
          if (e.shiftKey) return doIf(!isSearching, () => extendSelection(1));
          step(1);
          return true;
        case "ArrowUp":
          if (e.shiftKey) return doIf(!isSearching, () => extendSelection(-1));
          step(-1);
          return true;
        case "Tab":
          openNeighborTab(e.shiftKey ? -1 : 1);
          return true;
        case "`":
        case "~":
          return doIf(isGmail, () => openNeighborTab(e.key === "~" ? -1 : 1));
        case "n":
        case "p":
          return doIf(isGmail && isOpen, () => {
            const detail = e.key === "n" ? "next" : "prev";
            window.dispatchEvent(new CustomEvent(THREAD_NAV_EVENT, { detail }));
          });

        case "Enter":
          // A row, a word or a link that has the focus is what should be pressed
          if (document.activeElement?.closest("button, a, [role='textbox']")) return false;
          return doIf(isOpen, writeReply);
        case "o":
          return doIf(isGmail && isOpen, writeReply);
        case "c":
          state.openCompose("new");
          return true;
        case "r":
          return doIf(isOpen, () => writeReply("reply-all"));
        case "a":
          return doIf(isGmail && isOpen, () => writeReply("reply-all"));
        case "R":
          return doIf(isOpen, () => writeReply("reply"));
        case "f":
          return doIf(isOpen, () => writeReply("forward"));

        case "e":
          return act(batchArchive, archiveOpenThread);
        case "y":
          return isGmail && act(batchArchive, archiveOpenThread);
        case "#":
          return act(batchTrash, deleteOpenThread);
        case "u":
          return act(batchMarkUnread, markOpenThreadUnread);
        case "U":
          return isGmail && act(batchMarkUnread, markOpenThreadUnread);
        case "s":
          return act(batchToggleStar, toggleStar);
        case "h":
          return doIf(areSeveral || isOpen, () => state.setShowSnoozeMenu(!state.showSnoozeMenu));
        case "i": {
          const thread = selectOpenThread(state);
          if (!thread) return false;
          setNeedsYou(thread, !threadNeedsYou(thread));
          return true;
        }
        case "v":
          return doIf(selectOpenThread(state) !== undefined, () =>
            state.setShowMoveMenu(!state.showMoveMenu),
          );
        case "x":
          // Acting on several isn't offered for search results
          if (!selectedThreadId || isSearching) return false;
          state.toggleThreadSelected(selectedThreadId);
          return true;

        case "/":
          state.openSearch();
          return true;
        case "?":
          openPage("shortcuts");
          return true;
        case "z":
          return doIf(isGmail, () =>
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true })),
          );
        case "N":
          return doIf(isGmail, () => {
            const { currentAccountId, accounts } = state;
            const ids = currentAccountId ? [currentAccountId] : accounts.map(({ id }) => id);
            for (const id of ids) void window.api.sync.now(id);
          });
        default:
          return false;
      }
    };

    const pressWithCommand = (e: KeyboardEvent): boolean => {
      const state = useAppStore.getState();
      // On a Mac, Ctrl+F moves the cursor in a field
      const isFind = navigator.platform.startsWith("Mac") ? e.metaKey : e.ctrlKey;
      if (e.key === "j") state.setAgentPaletteOpen(true);
      else if (e.key === "k") state.openCommandPalette();
      else if (e.key === "f" && isFind) openAndFocusFindBar();
      else if (e.key.toLowerCase() === "e" && e.shiftKey) {
        window.dispatchEvent(new CustomEvent("toggle-ai-refine"));
      } else if (isInputFocused()) return false;
      else if (e.key === ",") state.setShowSettings(true);
      else if (e.key === "a" && state.activeSearchQuery === null) {
        state.selectAllThreads(listedThreads().map((thread) => thread.threadId));
      } else return false;
      return true;
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const state = useAppStore.getState();
      // Finding words moves the focus to what it found, so it takes every key itself
      if (state.isFindBarOpen) return;

      let isHandled: boolean;
      if (e.key === "Escape") {
        goBack();
        isHandled = true;
      } else if (e.metaKey || e.ctrlKey) {
        isHandled = pressWithCommand(e);
      } else {
        const isElsewhere =
          state.showSettings ||
          state.isCommandPaletteOpen ||
          state.isAgentPaletteOpen ||
          usePage.getState().page !== null;
        // Some keyboards type "#" and "?" with Alt and Shift together
        const isAlt = e.altKey && !e.shiftKey;
        const isTyping = isInputFocused() || isWritingHere();
        isHandled = !isElsewhere && !isAlt && !isTyping && press(e);
      }
      if (isHandled) e.preventDefault();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);
}
