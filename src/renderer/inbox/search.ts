import type { DashboardEmail, IpcResponse } from "../../shared/types";
import { trackEvent } from "../services/posthog";
import { useAppStore } from "../store";
import { mergeUniqueById, searchGmail } from "../utils/gmail-search";

const MOST = 500;

function accountIds(): string[] {
  const { currentAccountId, accounts } = useAppStore.getState();
  return currentAccountId ? [currentAccountId] : accounts.map(({ id }) => id);
}

/** Finds mail on this computer. */
export async function findHere(
  query: string,
  accountIds: string[],
  most: number,
): Promise<DashboardEmail[]> {
  const found = await Promise.all(
    accountIds.map(async (id) => {
      const response: IpcResponse<DashboardEmail[]> = await window.api.emails.search(
        query,
        id,
        most,
      );
      return response.success ? response.data : [];
    }),
  );
  return mergeUniqueById(found);
}

let latest = "";

/**
 * Shows the mail on this computer. What the last search found stays on screen
 * until this one is done, so the list doesn't blink at every letter.
 */
export async function searchHere(query: string): Promise<void> {
  latest = query;
  const found = await findHere(query, accountIds(), MOST);
  if (latest !== query) return;
  useAppStore.setState({
    activeSearchQuery: query,
    activeSearchResults: found,
    remoteSearchResults: [],
    remoteSearchStatus: "idle",
    remoteSearchError: null,
    remoteSearchNextPageToken: null,
    remoteSearchLoadingMore: false,
  });
}

/** Adds what Gmail finds, which is slower but covers all mail. */
export async function searchThere(query: string): Promise<void> {
  const state = useAppStore.getState();
  if (!state.isOnline || accountIds().length === 0) return;
  trackEvent("search_performed");
  state.setRemoteSearching();
  const outcome = await searchGmail(query, accountIds(), MOST);
  if (latest !== query) return;
  if (outcome.ok) {
    state.setRemoteSearchResults(outcome.emails);
    state.setRemoteSearchNextPageToken(outcome.nextPageToken);
  } else {
    state.setRemoteSearchError(outcome.error);
  }
}

export function forgetSearch(): void {
  latest = "";
  useAppStore.getState().clearActiveSearch();
}
