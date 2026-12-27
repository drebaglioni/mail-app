import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { IpcResponse } from "../../shared/types";
import { useSearchResults } from "../hooks/useSearchResults";
import { useAppStore, type EmailThread } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { openThread } from "./actions";
import { Rows } from "./Rows";
import { ThreadRow } from "./ThreadRow";

const NARROWING = [
  ["from:nina", "Sender"],
  ["to:sam", "Recipient"],
  ["subject:invoice", "Subject"],
  ['"exact words"', "In this order"],
  ["in:draft", "Drafts"],
];

const threadOf = (thread: EmailThread) => thread;

/** The words searched for, without the parts that only narrow it down. */
function wordsOf(query: string): RegExp | null {
  const words = (query.match(/"[^"]+"|\S+/g) ?? [])
    .map((word) => word.replace(/^(?:from|to|subject):/i, "").replace(/"/g, ""))
    .filter((word) => word && !/^\w+:/.test(word) && !/^(?:and|or|not)$/i.test(word))
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length > 0 ? new RegExp(`(${words.join("|")})`, "gi") : null;
}

/** The text from close before the words, so that they fit in the row, or nothing if it has none. */
function marked(text: string, words: RegExp): ReactNode {
  const at = text.search(words);
  if (at === -1) return null;
  const start = at < 24 ? 0 : text.lastIndexOf(" ", at - 12) + 1;
  // Splitting on a group keeps what it matched, at every odd place
  const parts = text.slice(start).split(words);
  return parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part));
}

/** The passage around the words in each email on this computer, by the email's id. */
function useExcerpts(query: string | null): ReadonlyMap<string, string> | undefined {
  const accountId = useAppStore((s) => s.currentAccountId);
  const { data } = useQuery({
    queryKey: ["search-excerpts", query, accountId],
    queryFn: async () => {
      const response: IpcResponse<Array<{ id: string; snippet: string }>> =
        await window.api.search.query(query, { accountId: accountId ?? undefined, limit: 100 });
      if (!response.success) throw new Error(response.error);
      return new Map(response.data.map(({ id, snippet }) => [id, snippet]));
    },
    enabled: query !== null,
    placeholderData: (previous) => previous,
  });
  return data;
}

/** Shows where the words were found: in the subject, or else in the email. */
function foundIn(
  thread: EmailThread,
  words: RegExp | null,
  excerpts: ReadonlyMap<string, string> | undefined,
): ReactNode {
  const subject = decodeHtmlEntities(thread.subject);
  if (!words) return subject;
  const texts = [...thread.emails]
    .reverse()
    .map(({ id, snippet }) => (excerpts?.get(id) ?? snippet ?? "").replace(/<\/?mark>/g, ""));
  for (const text of [subject, ...texts.map(decodeHtmlEntities)]) {
    const found = marked(text, words);
    if (found) return found;
  }
  return subject;
}

export function SearchList() {
  const { query, threads, status, isLoadingMore, hasMore, retry, loadMore } = useSearchResults();
  const excerpts = useExcerpts(query);

  if (query === null) {
    return (
      <div className="inbox-rows">
        {NARROWING.map(([example, meaning]) => (
          <p key={example} className="inbox-row" data-quiet="true">
            <b>{example}</b>
            <span>{meaning}</span>
          </p>
        ))}
      </div>
    );
  }

  const words = wordsOf(query);
  return (
    <Rows
      items={threads}
      threadOf={threadOf}
      renderRow={(thread) => (
        <ThreadRow
          thread={thread}
          isQuiet
          text={foundIn(thread, words, excerpts)}
          onClick={openThread}
        />
      )}
      label="Search results"
      testId="search-rows"
      topKey={query}
    >
      {status === "searching" && (
        <p className="inbox-none" role="status">
          Searching Gmail
        </p>
      )}
      {status === "error" && (
        <p className="inbox-none" role="alert">
          Couldn’t search Gmail <button onClick={() => void retry()}>Retry</button>
        </p>
      )}
      {threads.length === 0 && status !== "searching" && status !== "error" && (
        <p className="inbox-none">No results</p>
      )}
      {hasMore && (
        <p className="inbox-none">
          <button disabled={isLoadingMore} onClick={() => void loadMore()}>
            {isLoadingMore ? "Loading" : "More"}
          </button>
        </p>
      )}
    </Rows>
  );
}
