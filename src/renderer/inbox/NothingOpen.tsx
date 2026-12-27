import { selectInbox, useAppStore } from "../store";

/** The page when no email is open. It only speaks up when there is nothing left to do. */
export function NothingOpen() {
  const isDone = useAppStore(
    (s) =>
      s.emails.length > 0 && s.activeSearchQuery === null && selectInbox(s).needsYou.length === 0,
  );
  return (
    <section className="inbox-page" data-testid="inbox-clear">
      {isDone && <h1>No replies needed</h1>}
    </section>
  );
}
