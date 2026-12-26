import { selectInbox, useAppStore } from "../store";
import { getSenderIdentity } from "../services/email-capsule";

const MOST_BANDS = 7;

const KEYS = [
  ["J  K", "Next and previous"],
  ["⌘ ↵", "Send the reply"],
  ["E", "Archive"],
  ["H", "Snooze"],
  ["I", "This needs me, or doesn’t"],
  ["V", "Move to a tab"],
  ["/", "Search"],
  ["?", "Every shortcut"],
] as const;

/** What fills the reading side when no email is open. */
export function ClearScreen() {
  const inbox = useAppStore(selectInbox);
  const hasEmails = useAppStore((s) => s.emails.length > 0);
  if (!hasEmails) return <section className="inbox-clear" />;

  if (inbox.needsYou.length > 0) {
    return (
      <section className="inbox-clear">
        <dl className="inbox-keys">
          {KEYS.map(([key, does]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  const today = new Date().toDateString();
  const replied = inbox.groups.find((group) => group.id === "replied")?.threads ?? [];
  const names = [
    ...new Set(
      replied
        .filter((thread) => new Date(thread.latestEmail.date).toDateString() === today)
        .map((thread) => getSenderIdentity({ from: thread.displaySender }).name),
    ),
  ];

  return (
    <section className="inbox-clear" data-testid="inbox-clear">
      <div className="inbox-bands" aria-hidden={names.length === 0}>
        {names.slice(0, MOST_BANDS).map((name, i) => (
          <div
            key={name}
            style={{
              animationDelay: `${i * 55}ms`,
              backgroundColor: `color-mix(in oklch, var(--mark) ${100 - i * 11}%, var(--tint))`,
            }}
          >
            <b>{name}</b>
            you replied
          </div>
        ))}
      </div>
      <h2>Nobody needs you right now</h2>
      {names.length > 0 && (
        <p>
          You replied to {names.length} {names.length === 1 ? "person" : "people"} today.
        </p>
      )}
    </section>
  );
}
