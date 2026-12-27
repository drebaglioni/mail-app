import { useEffect, useRef } from "react";
import { useSearchResults, type SearchResults } from "../hooks/useSearchResults";
import { useAppStore } from "../store";
import { leaveSearch, openThread, showThread } from "./actions";
import { ThreadRow } from "./ThreadRow";

function summary({ threads, status }: SearchResults): string {
  const found = `${threads.length.toLocaleString()} ${threads.length === 1 ? "result" : "results"}`;
  if (status !== "searching") return threads.length === 0 ? "Nothing found" : found;
  return threads.length === 0 ? "Searching Gmail…" : `${found}, still searching Gmail…`;
}

/** Search results, in the inbox's place. */
export function SearchList() {
  const results = useSearchResults();
  const { query, threads, status, isLoadingMore, hasMore, retry, loadMore } = results;
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const listRef = useRef<HTMLDivElement>(null);

  // Opens the first result once per search, so closing it leaves it closed
  const first = threads[0];
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!first || openedFor.current === query) return;
    openedFor.current = query;
    const { selectedThreadId, composeState } = useAppStore.getState();
    if (!selectedThreadId && !composeState?.isOpen) showThread(first);
  }, [query, first]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedThreadId]);

  return (
    <section className="inbox-list" aria-label="Search results">
      <div className="inbox-say">
        <h2 data-testid="search-results-header">“{query}”</h2>
        <button onClick={leaveSearch}>Close search</button>
        <p role="status">{summary(results)}</p>
      </div>
      <div ref={listRef} className="inbox-scroll" data-testid="search-rows">
        {threads.map((thread) => (
          <ThreadRow
            key={thread.threadId}
            thread={thread}
            isCurrent={thread.threadId === selectedThreadId}
            onClick={openThread}
          />
        ))}
        {status === "error" && (
          <p className="inbox-none" role="alert">
            Couldn’t search Gmail, so this is only the mail on this computer.{" "}
            <button onClick={() => void retry()}>Try again</button>
          </p>
        )}
        {hasMore && (
          <p className="inbox-none">
            <button disabled={isLoadingMore} onClick={() => void loadMore()}>
              {isLoadingMore ? "Getting more…" : "More from Gmail"}
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
