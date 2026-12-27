import { useMemo } from "react";
import type { Ask } from "./email-page";
import { findQuote } from "./find-quote";

/** A plain-text email, with the sentence that asks for something highlighted. */
export function MarkedText({ text, ask }: { text: string; ask: Ask | undefined }) {
  const found = useMemo(() => (ask ? findQuote(text, ask.quote) : null), [text, ask]);
  if (!found) return <div className="inbox-plain">{text}</div>;
  return (
    <div className="inbox-plain">
      {text.slice(0, found.start)}
      <mark className="exo-mark">{text.slice(found.start, found.end)}</mark>
      {text.slice(found.end)}
    </div>
  );
}
