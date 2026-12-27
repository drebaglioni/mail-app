import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../store";
import { selectSearchThreads } from "../utils/searchResults";
import { leaveSearch, openThread } from "./actions";
import { forgetSearch, searchHere, searchThere } from "./search";

// Gmail is only asked once the user stops typing, since every question takes a while
const GMAIL_DELAY_MS = 400;

/** Takes the place of the tabs. The list shows what it finds as the user types. */
export function SearchField() {
  const isOpen = useAppStore((s) => s.isSearchOpen);
  const [text, setText] = useState(() => useAppStore.getState().activeSearchQuery ?? "");
  const query = text.trim();
  const inputRef = useRef<HTMLInputElement>(null);

  // Pressing "/" again goes back into the field
  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isOpen]);

  useEffect(() => {
    if (query === (useAppStore.getState().activeSearchQuery ?? "")) return;
    if (!query) {
      forgetSearch();
      return;
    }
    void searchHere(query);
    const waiting = setTimeout(() => void searchThere(query), GMAIL_DELAY_MS);
    return () => clearTimeout(waiting);
  }, [query]);

  const openFirst = () => {
    const [first] = selectSearchThreads(useAppStore.getState());
    if (!first) return;
    inputRef.current?.blur();
    openThread(first);
  };

  return (
    <div className="inbox-tabs titlebar-drag" role="search">
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => useAppStore.getState().openSearch()}
        onBlur={() => useAppStore.getState().closeSearch()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "ArrowDown") return;
          e.preventDefault();
          openFirst();
        }}
        placeholder="Search"
        aria-label="Search"
        spellCheck={false}
      />
      <button
        // Otherwise leaving the field would come first, and take this button away
        onMouseDown={(e) => e.preventDefault()}
        onClick={leaveSearch}
      >
        Close
      </button>
    </div>
  );
}
