import { selectInbox, useAppStore } from "../store";

/** The page when no email is open. It only speaks up when there is nothing left to do. */
export function NothingOpen() {
  const words = useAppStore((s) => {
    if (s.emails.length === 0 || s.activeSearchQuery !== null) return null;
    const { needsYou, others } = selectInbox(s);
    if (needsYou.length > 0) return null;
    // While AI is off, mail piles up that nobody has looked at yet
    const unsorted = others.filter(({ analysis }) => !analysis).length;
    if (unsorted === 0) return "No replies needed";
    return `${unsorted} ${unsorted === 1 ? "email" : "emails"} not sorted yet`;
  });
  return (
    <section className="inbox-page" data-testid="inbox-clear">
      {words && <h1>{words}</h1>}
    </section>
  );
}
