import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { getSenderIdentity } from "../services/email-capsule";
import { AskBox, Choice } from "./AskBox";
import { KeyList } from "./KeyList";
import { shortDate } from "./short-date";

const HOW_TO_NARROW = [
  { key: "from:nina", description: "Who sent it" },
  { key: "to:sam", description: "Who it went to" },
  { key: "subject:invoice", description: "Words in the subject" },
  { key: "“exact words”", description: "Those words, in that order" },
  { key: "in:draft", description: "Your drafts" },
];

type Found = {
  id: string;
  from: string;
  date: string;
  subject: string;
  snippet: string;
  source: "local" | "remote";
};

/** Suggestions while typing a search. Enter shows every result beside the email instead. */
export function SearchBox<T extends Found>({
  query,
  results,
  currentIndex,
  isSearching,
  inputRef,
  renderSnippet,
  onType,
  onKeyDown,
  onOpen,
  onSearchAll,
  onClose,
}: {
  query: string;
  results: T[];
  /** The one after the last result is "Search all your mail". */
  currentIndex: number;
  isSearching: boolean;
  inputRef: RefObject<HTMLInputElement>;
  renderSnippet: (snippet: string) => ReactNode;
  onType: (query: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onOpen: (result: T) => void;
  onSearchAll: () => void;
  onClose: () => void;
}) {
  return (
    <AskBox
      label="Search your mail"
      placeholder="Search your mail"
      currentIndex={currentIndex}
      inputRef={inputRef}
      value={query}
      onChange={onType}
      onKeyDown={onKeyDown}
      onClose={onClose}
    >
      {query.trim() === "" ? (
        <KeyList keys={HOW_TO_NARROW} />
      ) : (
        <>
          <div className="inbox-choices" data-testid="search-modal-results">
            {results.map((result, index) => (
              <button
                key={result.id}
                className="inbox-row"
                aria-current={index === currentIndex}
                onClick={() => onOpen(result)}
              >
                <b>{getSenderIdentity(result).name}</b>
                <time>
                  {result.source === "remote" && "Archived, "}
                  {shortDate(new Date(result.date).getTime())}
                </time>
                <span>
                  {decodeHtmlEntities(result.subject)}{" "}
                  <small>{renderSnippet(result.snippet)}</small>
                </span>
              </button>
            ))}
            {results.length === 0 && (
              <p role="status">{isSearching ? "Searching…" : "Nothing found yet"}</p>
            )}
          </div>
          <Choice
            data-search-all-mail="true"
            isCurrent={currentIndex === results.length || currentIndex === -1}
            onClick={onSearchAll}
          >
            Search all your mail for “{query.trim()}”
          </Choice>
        </>
      )}
    </AskBox>
  );
}
