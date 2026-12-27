import { useCallback } from "react";
import type { DashboardEmail, IpcResponse } from "../../shared/types";
import { useAppStore, type EmailThread } from "../store";
import { searchGmail } from "../utils/gmail-search";
import { selectSearchThreads } from "../utils/searchResults";

const PAGE_SIZE = 500;

export type SearchResults = {
  query: string | null;
  /** What was found on this computer and in Gmail, newest first. */
  threads: EmailThread[];
  status: "idle" | "searching" | "complete" | "error";
  isLoadingMore: boolean;
  hasMore: boolean;
  retry: () => Promise<void>;
  loadMore: () => Promise<void>;
};

export function useSearchResults(): SearchResults {
  const query = useAppStore((s) => s.activeSearchQuery);
  const threads = useAppStore(selectSearchThreads);
  const status = useAppStore((s) => s.remoteSearchStatus);
  const nextPageToken = useAppStore((s) => s.remoteSearchNextPageToken);
  const isLoadingMore = useAppStore((s) => s.remoteSearchLoadingMore);

  const retry = useCallback(async () => {
    const { activeSearchQuery, currentAccountId, accounts, isOnline, ...store } =
      useAppStore.getState();
    const accountIds = currentAccountId ? [currentAccountId] : accounts.map((a) => a.id);
    if (!activeSearchQuery || accountIds.length === 0 || !isOnline) return;

    store.setRemoteSearching();
    const outcome = await searchGmail(activeSearchQuery, accountIds, PAGE_SIZE);
    if (useAppStore.getState().activeSearchQuery !== activeSearchQuery) return;
    if (!outcome.ok) {
      store.setRemoteSearchError(outcome.error);
      return;
    }
    store.setRemoteSearchResults(outcome.emails);
    store.setRemoteSearchNextPageToken(outcome.nextPageToken);
  }, []);

  const loadMore = useCallback(async () => {
    const state = useAppStore.getState();
    const { activeSearchQuery, remoteSearchNextPageToken, currentAccountId } = state;
    if (!activeSearchQuery || !remoteSearchNextPageToken || !currentAccountId) return;
    if (state.remoteSearchLoadingMore) return;

    state.setRemoteSearchLoadingMore(true);
    try {
      const response: IpcResponse<{ emails: DashboardEmail[]; nextPageToken?: string }> =
        await window.api.emails.searchRemote(
          activeSearchQuery,
          currentAccountId,
          PAGE_SIZE,
          remoteSearchNextPageToken,
        );
      if (!response.success) return;
      if (useAppStore.getState().activeSearchQuery !== activeSearchQuery) return;
      state.appendRemoteSearchResults(response.data.emails);
      state.setRemoteSearchNextPageToken(response.data.nextPageToken ?? null);
    } catch {
      // Asking for more again is the way to retry
    } finally {
      state.setRemoteSearchLoadingMore(false);
    }
  }, []);

  return {
    query,
    threads,
    status,
    isLoadingMore,
    hasMore: nextPageToken !== null && status === "complete",
    retry,
    loadMore,
  };
}
