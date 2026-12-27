import { selectInbox, useAppStore } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { KeyList } from "./KeyList";

const MOST_NAMES = 6;

const KEYS = [
  { key: "J K", description: "Next and previous" },
  { key: "⌘↵", description: "Send the reply" },
  { key: "E", description: "Archive" },
  { key: "H", description: "Snooze" },
  { key: "I", description: "This needs me, or doesn’t" },
  { key: "V", description: "Move to a tab" },
  { key: "/", description: "Search" },
  { key: "?", description: "Every shortcut" },
];

/** What fills the reading side when no email is open. */
export function ClearScreen() {
  const { needsYou, unsorted, groups } = useAppStore(selectInbox);
  const hasEmails = useAppStore((s) => s.emails.length > 0);
  if (!hasEmails) return <section className="inbox-clear" />;

  if (needsYou.length > 0 || unsorted.length > 0) {
    return (
      <section className="inbox-clear">
        <KeyList keys={KEYS} />
      </section>
    );
  }

  const today = new Date().toDateString();
  const replied = groups.find((group) => group.id === "replied")?.threads ?? [];
  const names = [
    ...new Set(
      replied
        .filter((thread) => new Date(thread.latestEmail.date).toDateString() === today)
        .map((thread) => getSenderIdentity({ from: thread.displaySender }).name),
    ),
  ];
  const listed =
    names.length > MOST_NAMES
      ? [...names.slice(0, MOST_NAMES), `${names.length - MOST_NAMES} more`]
      : names;

  return (
    <section className="inbox-clear" data-testid="inbox-clear">
      <h2>Nobody needs you right now</h2>
      {listed.length > 0 && (
        <p>Today you replied to {new Intl.ListFormat(undefined).format(listed)}.</p>
      )}
    </section>
  );
}
